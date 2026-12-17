import 'server-only';
import WebSocket from 'ws';
import { createKalshiWebSocketHeaders, hasKalshiCredentials } from '@/services/kalshi/kalshi.auth';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';

const owner = Symbol.for('bitcointracker.kalshi.brti');
const endpoint = 'wss://external-api-ws.kalshi.com/trade-api/ws/v2';

export const readSettlementTick = (frame, receivedAt) => {
  if (
    frame?.type !== 'cfbenchmarks_value' ||
    frame.msg?.index_id !== 'BRTI' ||
    !Number.isSafeInteger(receivedAt) ||
    typeof frame.msg.data !== 'string'
  )
    return null;
  let event;
  try {
    event = JSON.parse(frame.msg.data);
  } catch {
    return null;
  }
  const value = parseDecimalUnits(event?.value, 8);
  if (
    event?.type !== 'value' ||
    event.id !== 'BRTI' ||
    !Number.isSafeInteger(event.time) ||
    event.time <= 0 ||
    event.time % 1000 ||
    event.time > receivedAt ||
    receivedAt - event.time > 60_000 ||
    value === null ||
    value <= 0n ||
    value > 100_000_000_000_000_000n
  )
    return null;
  return {
    sourceId: 'cf-brti',
    provenance: 'kalshi-cfbenchmarks-value',
    eventAt: event.time,
    value: event.value,
    receivedAt,
    availableAt: receivedAt,
  };
};

// Only the recorder owns this optional subscription. HTTP requests never
// start connections. Reconnection never fills in missing historical samples.
export const startSettlementFeed = ({
  environment = process.env,
  Socket = WebSocket,
  now = Date.now,
  sign = createKalshiWebSocketHeaders,
} = {}) => {
  if (environment.KALSHI_BRTI_ENABLED !== '1' || !hasKalshiCredentials(environment))
    return () => {};
  if (!process[owner]) {
    let socket;
    let retry;
    let stopped = false;
    let lastAt = 0;
    const ticks = [];
    const reconnect = () => {
      if (stopped || retry) return;
      retry = setTimeout(connect, 30_000);
      retry.unref?.();
    };
    const connect = () => {
      retry = null;
      if (stopped) return;
      let connection;
      try {
        connection = new Socket(endpoint, {
          headers: sign(environment, now()),
          handshakeTimeout: 10_000,
          maxPayload: 64_000,
          perMessageDeflate: false,
          followRedirects: false,
        });
      } catch {
        reconnect();
        return;
      }
      socket = connection;
      lastAt = now();
      connection.on('open', () => {
        try {
          connection.send(
            JSON.stringify({
              id: 1,
              cmd: 'subscribe',
              params: {
                channels: ['cfbenchmarks_value'],
                index_ids: ['BRTI'],
              },
            }),
          );
        } catch {
          connection.terminate();
        }
      });
      connection.on('message', (raw) => {
        if (stopped || socket !== connection) return;
        const receivedAt = now();
        let frame;
        try {
          frame = JSON.parse(raw.toString());
        } catch {
          return;
        }
        const tick = readSettlementTick(frame, receivedAt);
        if (!tick) return;
        lastAt = receivedAt;
        ticks.push(tick);
        while (ticks.length > 240 || ticks[0]?.receivedAt < receivedAt - 120_000) ticks.shift();
      });
      connection.on('error', () => connection.terminate());
      connection.on('close', () => {
        if (socket === connection) {
          socket = null;
          reconnect();
        }
      });
    };
    const health = setInterval(() => {
      if (now() - lastAt > 30_000) socket?.terminate();
    }, 15_000);
    health.unref?.();
    process[owner] = {
      ticks,
      users: 0,
      stop: () => {
        stopped = true;
        clearTimeout(retry);
        clearInterval(health);
        socket?.terminate();
      },
    };
    connect();
  }
  const active = process[owner];
  active.users++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--active.users === 0) {
      active.stop();
      delete process[owner];
    }
  };
};

export const readSettlementSamples = (start, end, cutoff) =>
  (process[owner]?.ticks ?? []).filter(
    (tick) => tick.eventAt > start && tick.eventAt <= end && tick.availableAt <= cutoff,
  );
