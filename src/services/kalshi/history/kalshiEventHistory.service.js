import 'server-only';
import { randomUUID } from 'node:crypto';
import { fetchKalshiResource } from '../kalshi.transport';
import { assertKalshiTicker, parseKalshiSeries } from '../kalshi.validation';

const isTime = (value) => Number.isSafeInteger(value) && value > 0;
const failure = (status) => {
  if (status === 404)
    return { status: 'missing', reason: 'Requested historical resource was not found.' };
  if ([401, 403].includes(status))
    return {
      status: 'unauthorized',
      reason: 'Credentials or historical-data entitlement were denied.',
    };
  if (status === 429)
    return { status: 'rate-limited', reason: 'The shared Kalshi read allowance requires a retry.' };
  return { status: 'unavailable', reason: 'Requested historical resource could not be read.' };
};

/**
 * Retrospective evidence only. Source times never become historical availability times.
 * Kalshi Trade API v2; official documentation reviewed 2026-11-07 UTC:
 * https://docs.kalshi.com/getting_started/historical_data
 * https://docs.kalshi.com/api-reference/historical/get-historical-market
 */
export const fetchKalshiEventHistory = async ({
  tickers,
  request = fetchKalshiResource,
  now = Date.now,
} = {}) => {
  const capturedAt = now();
  if (!isTime(capturedAt))
    throw new TypeError('Historical capture requires a UTC millisecond clock.');
  // These are bounded local operation limits, not exchange capabilities.
  if (!Array.isArray(tickers) || tickers.length > 100 || new Set(tickers).size !== tickers.length)
    throw new TypeError('Choose at most 100 unique KXBTC15M tickers.');
  tickers.forEach(assertKalshiTicker);
  if (!tickers.length) throw new TypeError('Choose at least one KXBTC15M ticker.');

  const supplementId = randomUUID();
  const captures = [];
  const requests = [];
  const coverage = {
    requestedTickers: [...tickers],
    receivedTickers: [],
    missingMarkets: [],
    requestedReferenceHours: [],
    referenceHours: [],
    seriesReceived: false,
    historicalOrderBooks: 'unavailable',
    originalAvailability: 'unknown',
  };
  const read = async (kind, resourcePath, ticker = null) => {
    let rawPayload;
    let receivedAt;
    try {
      rawPayload = await request(resourcePath);
      receivedAt = now();
      if (!isTime(receivedAt)) throw new Error('Invalid receive clock.');
    } catch (error) {
      receivedAt = now();
      if (!isTime(receivedAt))
        throw new TypeError('Historical capture requires a UTC millisecond clock.');
      const httpStatus = Number.isSafeInteger(error?.status) ? error.status : null;
      const report = {
        kind,
        resourcePath,
        ticker,
        receivedAt,
        httpStatus,
        ...failure(httpStatus),
      };
      requests.push(report);
      return { capture: null, report };
    }
    const report = {
      kind,
      resourcePath,
      ticker,
      receivedAt,
      httpStatus: 200,
      status: 'available',
      reason: null,
    };
    requests.push(report);
    let capture;
    try {
      // Preserve the parsed source body, including malformed semantic responses, for audit.
      const text = JSON.stringify(rawPayload);
      if (text === undefined) throw new Error('No source payload.');
      capture = {
        id: `${supplementId}:${captures.length + 1}`,
        kind,
        resourcePath,
        receivedAt,
        rawPayload: JSON.parse(text),
        provenance: 'retrospective-history',
        originalAvailability: 'unknown',
      };
      captures.push(capture);
    } catch {
      report.status = 'invalid';
      report.reason = 'Historical response was not a supported JSON payload.';
      return { capture: null, report };
    }
    return { capture, report };
  };

  const series = await read('series', '/series/KXBTC15M');
  if (series.capture) {
    try {
      parseKalshiSeries(series.capture.rawPayload);
      coverage.seriesReceived = true;
    } catch {
      series.report.status = 'invalid';
      series.report.reason =
        'Series metadata failed validation; historical rule coverage is incomplete.';
    }
  }
  for (const ticker of tickers) {
    let market = await read('market', `/markets/${ticker}`, ticker);
    if (market.report.httpStatus === 404)
      market = await read('market', `/historical/markets/${ticker}`, ticker);
    const returned = market.capture?.rawPayload?.market ?? market.capture?.rawPayload;
    if (market.capture && returned?.ticker === ticker) coverage.receivedTickers.push(ticker);
    else {
      if (market.capture) {
        market.report.status = 'invalid';
        market.report.reason =
          'Historical market identity is absent or differs from the requested contract.';
      }
      coverage.missingMarkets.push({ ticker, reason: market.report.reason });
    }
  }
  return {
    schemaVersion: 'event-historical-supplement-v1',
    supplementId,
    capturedAt,
    captures,
    requests,
    coverage,
  };
};
