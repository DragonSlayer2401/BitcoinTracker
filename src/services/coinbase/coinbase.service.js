const COINBASE_BASE_URL = 'https://api.exchange.coinbase.com';
const REQUEST_TIMEOUT_MS = 8_000;
const CLOCK_TOLERANCE_MS = 60_000;
const DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const UTC_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

function parseDecimal(value, field, allowZero = false) {
  if (typeof value !== 'string' || !DECIMAL_PATTERN.test(value)) {
    throw new Error(`Invalid Coinbase ${field}.`);
  }

  const number = Number(value);
  if (!Number.isFinite(number) || (allowZero ? number < 0 : number <= 0)) {
    throw new Error(`Invalid Coinbase ${field}.`);
  }

  return number;
}

function isPositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

// Exchange timestamps identify the last trade, not the time the request was received.
// https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-ticker
export function parseTicker(payload, receivedAt = Date.now()) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid Coinbase ticker.');
  }

  if (!Number.isSafeInteger(receivedAt) || receivedAt <= 0) {
    throw new Error('Invalid ticker receipt time.');
  }

  const { time: timestamp } = payload;
  const time = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;

  if (
    typeof timestamp !== 'string' ||
    !UTC_TIMESTAMP_PATTERN.test(timestamp) ||
    !Number.isFinite(time) ||
    time <= 0 ||
    time > receivedAt + CLOCK_TOLERANCE_MS ||
    new Date(time).toISOString().slice(0, 19) !== timestamp.slice(0, 19)
  ) {
    throw new Error('Invalid Coinbase ticker time.');
  }

  const price = parseDecimal(payload.price, 'ticker price');
  const bid = parseDecimal(payload.bid, 'ticker bid');
  const ask = parseDecimal(payload.ask, 'ticker ask');
  const volume = parseDecimal(payload.volume, 'ticker volume', true);

  if (bid > ask) {
    throw new Error('Invalid Coinbase bid and ask.');
  }

  return { price, time, receivedAt, bid, ask, volume };
}

// Coinbase candle tuples: [bucket start seconds, low, high, open, close, volume].
// Missing intervals remain missing; no synthetic candles or prices are created.
// https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles
export function parseCandles(payload, receivedAt = Date.now()) {
  if (!Array.isArray(payload)) {
    throw new Error('Invalid Coinbase candles.');
  }

  if (!Number.isSafeInteger(receivedAt) || receivedAt <= 0) {
    throw new Error('Invalid candle receipt time.');
  }

  const candlesByTime = new Map();

  for (const row of payload) {
    if (!Array.isArray(row) || row.length !== 6) {
      throw new Error('Invalid Coinbase candle.');
    }

    const [seconds, low, high, open, close, volume] = row;
    const time = seconds * 1_000;

    if (
      !Number.isSafeInteger(seconds) ||
      seconds <= 0 ||
      seconds % 60 !== 0 ||
      !Number.isSafeInteger(time) ||
      time > receivedAt + CLOCK_TOLERANCE_MS ||
      ![low, high, open, close].every(isPositiveNumber) ||
      typeof volume !== 'number' ||
      !Number.isFinite(volume) ||
      volume < 0 ||
      low > high ||
      open < low ||
      open > high ||
      close < low ||
      close > high
    ) {
      throw new Error('Invalid Coinbase candle values.');
    }

    const candle = { time, open, high, low, close, volume };
    const previous = candlesByTime.get(time);

    if (
      previous &&
      ['open', 'high', 'low', 'close', 'volume'].some((field) => previous[field] !== candle[field])
    ) {
      throw new Error('Conflicting Coinbase candles for the same minute.');
    }

    candlesByTime.set(time, candle);
  }

  return [...candlesByTime.values()].sort((first, second) => first.time - second.time);
}

export class MarketDataError extends Error {
  constructor(message, status = 502) {
    super(message);
    this.name = 'MarketDataError';
    this.status = status;
  }
}

async function fetchCoinbaseResource(path, parseResponse) {
  let response;

  try {
    response = await fetch(`${COINBASE_BASE_URL}${path}`, {
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new MarketDataError('Coinbase took too long to respond. Please retry.', 504);
    }

    throw new MarketDataError('Unable to reach Coinbase market data. Please retry.');
  }

  if (!response.ok) {
    const error = new MarketDataError(
      'Coinbase market data is temporarily unavailable. Please retry.',
      response.status === 429 ? 429 : 502,
    );
    if (response.status === 429) {
      const header = response.headers?.get('retry-after');
      const delay = /^\d+$/.test(header ?? '')
        ? Number(header) * 1000
        : Date.parse(header) - Date.now();
      if (Number.isSafeInteger(delay) && delay > 0) error.retryAfterMs = delay;
    }
    throw error;
  }

  try {
    const payload = await response.json();
    return parseResponse(payload, Date.now(), response.headers);
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new MarketDataError('Coinbase took too long to respond. Please retry.', 504);
    }

    throw new MarketDataError('Coinbase returned invalid market data. Please retry.');
  }
}

export function fetchCoinbaseTicker() {
  return fetchCoinbaseResource('/products/BTC-USD/ticker', parseTicker);
}

export function fetchCoinbaseTradePage(after) {
  const query = new URLSearchParams({ limit: '1000' });
  if (after) query.set('after', after);
  return fetchCoinbaseResource(
    '/products/BTC-USD/trades?' + query,
    (trades, receivedAt, headers) => ({
      trades,
      receivedAt,
      after: headers.get('cb-after'),
    }),
  );
}

export async function fetchCoinbaseCandles() {
  const completedThrough = Math.floor(Date.now() / 60_000) * 60_000;
  const { minutes, conflicts } = await fetchCoinbaseRecoveryCandles(
    completedThrough - 180 * 60_000,
    completedThrough,
  );
  if (!minutes.length && conflicts.length)
    throw new MarketDataError('Coinbase returned invalid market data. Please retry.');
  return minutes;
}

// Chart structure and recovery use the same completed BTC-USD ranges. Share
// the original response and its receipt, including an in-flight request.
export const createCoinbaseCandleRangeReader = () => {
  const cached = new Map();
  const pending = new Map();
  return async (startsAt, endsAt) => {
    const requestedAt = Date.now();
    if (
      ![startsAt, endsAt].every(
        (time) => Number.isSafeInteger(time) && time > 0 && time % 60_000 === 0,
      ) ||
      startsAt >= endsAt ||
      endsAt > requestedAt ||
      endsAt - startsAt > 300 * 60_000
    )
      throw new RangeError('Invalid Coinbase historical candle range.');
    const key = startsAt + '/' + endsAt;
    const prior = cached.get(key);
    if (prior && prior.receivedAt <= requestedAt && requestedAt - prior.receivedAt < 3_600_000)
      return prior;
    if (pending.has(key)) return pending.get(key);
    const parameters = new URLSearchParams({
      granularity: '60',
      start: new Date(startsAt).toISOString(),
      end: new Date(endsAt).toISOString(),
    });
    const request = fetchCoinbaseResource(`/products/BTC-USD/candles?${parameters}`, (payload) => {
      const receivedAt = Date.now();
      if (!Array.isArray(payload) || payload.length > 300) throw new Error('Invalid candle range.');
      let parsed = null;
      try {
        parsed = parseCandles(payload, receivedAt);
      } catch {
        // Recovery can still identify valid buckets individually in a partial page.
      }
      const result = { payload, parsed, receivedAt, requestedAt };
      const valid = parsed?.filter(
        (row) => row.time >= startsAt && row.time < endsAt && row.volume > 0,
      );
      if (
        endsAt <= Math.floor(requestedAt / 3_600_000) * 3_600_000 &&
        valid?.length === (endsAt - startsAt) / 60_000
      ) {
        cached.set(key, result);
        if (cached.size > 12) cached.delete(cached.keys().next().value);
      }
      return result;
    }).finally(() => pending.delete(key));
    pending.set(key, request);
    return request;
  };
};
const readHistoricalCandles = createCoinbaseCandleRangeReader();

// Preserve holes and flag conflicted buckets so an overlapping live page
// cannot fill a dispute.
export const fetchCoinbaseRecoveryCandles = async (
  startsAt,
  endsAt,
  readRange = readHistoricalCandles,
) => {
  const { payload, parsed, receivedAt, requestedAt } = await readRange(startsAt, endsAt);
  if (parsed) {
    const covered = parsed.filter((row) => row.time >= startsAt && row.time < endsAt);
    return {
      startsAt,
      endsAt,
      receivedAt,
      availableAt: Date.now(),
      minutes: covered.filter((row) => row.volume > 0).map((row) => Object.freeze(row)),
      conflicts: covered.filter((row) => !row.volume).map((row) => row.time),
    };
  }
  const candles = new Map();
  for (const tuple of payload) {
    const time = tuple?.[0] * 1000;
    if (!Number.isSafeInteger(time) || time <= 0 || time % 60_000)
      throw new Error('Invalid bucket clock.');
    // Coinbase can return additional ticks preceding the requested range.
    if (time < startsAt || time >= endsAt || time + 60_000 > requestedAt) continue;
    let current;
    try {
      [current] = parseCandles([tuple], receivedAt);
    } catch {
      current = null;
    }
    const previous = candles.get(time);
    if (
      !current ||
      !current.volume ||
      (previous !== undefined &&
        (!previous ||
          ['open', 'close', 'high', 'low', 'volume'].some(
            (field) => previous[field] !== current[field],
          )))
    )
      candles.set(time, null);
    else candles.set(time, current);
  }
  const minutes = [];
  const conflicts = [];
  for (const [time, candle] of [...candles].sort(([a], [b]) => a - b)) {
    if (candle) minutes.push(Object.freeze(candle));
    else conflicts.push(time);
  }
  return { startsAt, endsAt, receivedAt, availableAt: Date.now(), minutes, conflicts };
};
