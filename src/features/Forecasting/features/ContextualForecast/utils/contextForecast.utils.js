import {
  contextFeatureSchemaVersion,
  contextModelVersion,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextModels.config';
import { isKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  confirmedProxySlot,
  readOpeningIndex,
  readSettlementWindow,
} from '../../LiveEstimates/utils/kalshi/settlementWindow.utils';
import { readContextInputs } from './contextInputs.utils';
import { validContextTiming } from './contextTiming.utils';
import { buildCases } from './contextScenarios.utils';
import { analogSignature, evaluateCases } from './contextAnalogs.utils';

export const readPublishedTarget = ({ market, marketAvailableAt, round, decisionAt }) =>
  decisionAt >= round.startsAt &&
  isKalshiContract(market) &&
  market.startsAt === round.startsAt &&
  market.expiresAt === round.expiresAt &&
  ['open', 'active'].includes(market.status) &&
  [market.receivedAt, marketAvailableAt].every(Number.isSafeInteger) &&
  market.receivedAt >= round.startsAt &&
  market.receivedAt <= marketAvailableAt &&
  marketAvailableAt <= decisionAt &&
  (market.specification?.receivedAt ?? 0) <= marketAvailableAt
    ? market.target
    : null;

const openingInformation = (packet, target) => {
  const { openingSamples, round, decisionAt, market } = packet;
  const slots = new Map();
  for (const item of openingSamples?.coinbase ?? []) {
    if (
      ![item.tradeAt, item.eventAt, item.receivedAt, item.availableAt].every(
        Number.isSafeInteger,
      ) ||
      item.eventAt <= round.startsAt - 60000 ||
      item.eventAt > round.startsAt ||
      item.eventAt % 1000 ||
      (item.tradeAt > item.receivedAt && !confirmedProxySlot(item)) ||
      item.receivedAt > item.availableAt ||
      item.tradeAt > item.eventAt ||
      item.eventAt - item.tradeAt > 5000 ||
      item.eventAt > item.availableAt ||
      item.availableAt > decisionAt ||
      !Number.isFinite(item.price) ||
      item.price <= 0
    )
      continue;
    slots.set(
      item.eventAt,
      slots.has(item.eventAt) && slots.get(item.eventAt) !== item.price ? null : item.price,
    );
  }
  const values = [...slots.values()].filter(Number.isFinite);
  return {
    proxyCount: values.length,
    proxyAverage: values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null,
    official:
      target && market.specification
        ? readSettlementWindow({
            contract: market,
            asOf: decisionAt,
            samples: openingSamples?.brti,
            opening: true,
          })
        : readOpeningIndex(openingSamples?.brti, round.startsAt, decisionAt),
  };
};

export const buildContextForecast = (
  packet,
  checkpoint,
  history = [],
  provenance = 'prospective',
) => {
  const {
    round: { startsAt, expiresAt },
    decisionAt,
  } = packet;
  const target = readPublishedTarget(packet);
  const targetAvailableAt = target ? packet.marketAvailableAt : null;
  const timing = { startsAt, expiresAt, checkpoint, decisionAt, target, targetAvailableAt };
  if (!validContextTiming({ ...timing, issuedAt: decisionAt })) return null;
  const input = readContextInputs(packet);
  if (!input) return null;
  const { technical, anchor, features, evidence, regime, volatility, clocks } = input;
  const { trend, structure, resistance, support, relationships, families } = technical;
  const { price } = anchor;
  const sigma = features.volatility_realizedVolatility30 || features.volatility_ewma;
  const scale = sigma > 0 ? price * sigma * Math.sqrt((expiresAt - decisionAt) / 60000) : null;
  const active = (level) =>
    ['developing', 'accepted', 'weak', 'retest', 'exhaustion'].includes(level?.breakout?.state);
  const breakDirection = active(resistance) === active(support) ? 0 : active(resistance) ? 1 : -1;
  const opening = openingInformation(packet, target);
  features.openingProxyDistance =
    scale && opening.proxyAverage ? (price - opening.proxyAverage) / scale : null;
  features.openingProxyCount = opening.proxyCount;
  features.openingOfficialCount = opening.official?.observedCount ?? null;
  features.openingOfficialDistance =
    scale && opening.official?.observedAverage
      ? (price - opening.official.observedAverage) / scale
      : null;
  const row = {
    ...timing,
    modelVersion: contextModelVersion,
    featureSchemaVersion: contextFeatureSchemaVersion,
    provenance,
    price,
    anchor,
    technical,
    features,
    regime,
    volatility,
    clocks,
    sigma,
    scale,
    opening,
    quote: packet.executionQuote ?? null,
    ticker: target ? packet.market.ticker : null,
    trendDirection: trend.direction,
    protectedLevel: structure.protectedLevel,
    boundaries: { support: support?.level ?? null, resistance: resistance?.level ?? null },
    breakDirection,
    maturity: trend.stage,
    conflict: relationships.conflict,
    transition: structure.state,
    setup: technical.movement,
    pattern: evidence.pattern ?? null,
  };
  Object.assign(features, families.C, families.D, families.E, families.pressure);
  const cases = buildCases({ ...row, evidence });
  Object.assign(features, cases.features);
  row.signature = analogSignature(row);
  const { analogs, hypotheses } = evaluateCases(row, cases, history);
  Object.assign(features, {
    analogUp: analogs.probabilityUp,
    analogContinuation: analogs.probabilityContinuation,
    analogReversal: analogs.probabilityReversal,
  });
  return { ...row, hypotheses, analogs };
};
