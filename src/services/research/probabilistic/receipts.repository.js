import 'server-only';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { getOpeningFeedsAtCutoff } from '@/features/Forecasting/features/RoundForecast/utils/openingPriceFeeds.utils';
import { readCoinbaseReferenceSamples } from '@/services/coinbase/roundPressure.service';
import { readSettlementSamples } from '../roundMonitoring/settlementFeed.service';
import { INDICATOR_HISTORY_MINUTES } from '@/features/Forecasting/features/TechnicalForecast/utils/indicatorHistory.config';
import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';

export const digest = (text) => createHash('sha256').update(text).digest('hex');

export const storeSource = async (tx, value) => {
  const text = JSON.stringify(value);
  const id = digest(text);
  await tx.execute({
    sql: 'INSERT INTO probabilistic_sources(digest,compressed) VALUES(?,?) ON CONFLICT DO NOTHING',
    args: [id, gzipSync(text, { level: 1 })],
  });
  return id;
};

export const readSource = async (tx, id) => {
  const { rows } = await tx.execute({
    sql: 'SELECT compressed FROM probabilistic_sources WHERE digest=?',
    args: [id],
  });
  if (!rows.length) throw new Error('Missing forecast source.');
  const text = gunzipSync(rows[0].compressed).toString();
  if (digest(text) !== id) throw new Error('Forecast source checksum mismatch.');
  return JSON.parse(text);
};

export const freezePacket = (round, decisionAt, evidence, technical, reason) => {
  const feeds = evidence?.marketData ?? {};
  const marketData = getOpeningFeedsAtCutoff(feeds, decisionAt);
  const known = (at) => Number.isSafeInteger(at) && at > 0 && at <= decisionAt;
  marketData.spotTrades = (marketData.spotTrades ?? []).filter(
    (trade) =>
      known(trade?.availableAt) &&
      trade.time <= trade.receivedAt &&
      trade.receivedAt <= trade.availableAt,
  );
  if (!known(marketData.spotTickerAvailableAt)) {
    delete marketData.spotTicker;
    delete marketData.spotTickerAvailableAt;
  }
  if (!known(marketData.tradeForecastAvailableAt)) delete marketData.tradeForecast;
  if (known(feeds.candlesFailedAt)) marketData.candlesFailedAt = feeds.candlesFailedAt;
  const sample =
    evidence?.sample?.issue?.decisionAt === decisionAt
      ? { ...evidence.sample, spotTrades: marketData.spotTrades }
      : null;
  const prices = evidence?.observedPrices;
  const observedPrices =
    prices?.decisionAt === decisionAt
      ? { ...prices, trendPrices: prices.readTrendPrices?.() }
      : null;
  const marketPressure = evidence?.marketPressure;
  const modelAt = evidence?.modelAvailableAt;
  const quoteAt = evidence?.marketAvailableAt;
  const quote =
    known(quoteAt) &&
    evidence.markets?.find(
      (m) =>
        m.startsAt === round.startsAt &&
        m.expiresAt === round.expiresAt &&
        m.seriesTicker === 'KXBTC15M' &&
        m.receivedAt <= quoteAt &&
        decisionAt - m.receivedAt <= 15000 &&
        Number.isFinite(m.yesBid) &&
        Number.isFinite(m.yesAsk) &&
        m.yesBid >= 0 &&
        m.yesAsk <= 1 &&
        m.yesAsk >= m.yesBid,
    );
  // Serialize before executing the model. No mutable collector objects or lazy accessors
  // can enter inference unless their values are present in this exact packet.
  return JSON.parse(
    JSON.stringify({
      round,
      decisionAt,
      technical,
      reason,
      marketData,
      sample,
      observedPrices,
      marketRegime: sample?.marketRegime ?? null,
      marketPressure: known(marketPressure?.capturedAt) ? marketPressure : null,
      chartModel: known(modelAt) ? evidence.model : null,
      modelAvailableAt: known(modelAt) ? modelAt : null,
      historyMinutes: INDICATOR_HISTORY_MINUTES,
      featureSchemaVersion: openingFeatureVersion,
      quote: quote
        ? {
            ticker: quote.ticker,
            bid: quote.yesBid,
            ask: quote.yesAsk,
            receivedAt: quote.receivedAt,
            availableAt: quoteAt,
          }
        : null,
      openingSamples: {
        brti: readSettlementSamples(round.startsAt - 60000, round.startsAt, decisionAt),
        coinbase: readCoinbaseReferenceSamples(round.startsAt - 60000, round.startsAt, decisionAt),
      },
    }),
  );
};

export const recordAttempt = async (tx, check, at) => {
  if (!check.evidence) return;
  const packet = freezePacket(check.round, check.observedAt, check.evidence, null, check.reason);
  const hash = await storeSource(tx, packet);
  await tx.execute({
    sql: 'INSERT INTO probabilistic_attempts(starts_at,decision_at,recorded_at,reason,source_hash) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING',
    args: [check.round.startsAt, check.observedAt, at, check.reason, hash],
  });
};

export const recordSettlement = async (tx, round, resolution, asOf) => {
  const receipt = JSON.stringify({
    contract: resolution.contract,
    outcome: resolution.outcome,
    availableAt: resolution.availableAt,
    status: resolution.status,
  });
  await tx.execute({
    sql: `INSERT INTO probabilistic_settlements(starts_at,recorded_at,digest,receipt)
 SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM probabilistic_openings WHERE starts_at=?)
 OR EXISTS(SELECT 1 FROM contextual_snapshots WHERE starts_at=?) ON CONFLICT DO NOTHING`,
    args: [round.startsAt, asOf, digest(receipt), receipt, round.startsAt, round.startsAt],
  });
};
