// @ts-check
import {
  getKalshiOutcome,
  isKalshiContract,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  hasSupportedKalshiSpecificationRuleText,
  hasSupportedKalshiSpecificationTimestamps,
  parseKalshiUtcTimestamp,
} from '@/features/MarketData/utils/kalshi/marketSpecification.utils';
import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';

const api = 'https://external-api.kalshi.com/trade-api/v2';
const terms = 'https://assets.kalshi.com/contract_terms/CRYPTO.pdf';
const grid = 'https://docs.kalshi.com/websockets/cfbenchmarks-value';
const compatibleReasons = new Set([
  'missing_or_invalid_price_grid',
  'unverified_quantity_rules',
  'unverified_halfway_rounding',
  'missing_or_invalid_expirationAt',
  'contract_expiration_schedule_conflict',
]);
const unavailable = (reason) => ({ status: 'unavailable', reason, amendmentCutoffAt: null });

const matchesWindow = (window, end) =>
  window?.startAt === end - 60_000 &&
  window.endAt === end &&
  window.startInclusive === false &&
  window.endInclusive === true &&
  window.sampleCount === 60 &&
  window.sampleIntervalMs === 1000;

const hasSources = (specification) => {
  if (!Array.isArray(specification.sources)) return false;
  const required = [
    ['kalshi-market', api + '/markets/' + specification.marketTicker],
    ['kalshi-series', api + '/series/KXBTC15M'],
    ['kalshi-contract-terms', terms],
    ['kalshi-benchmark-window', grid],
  ];
  return required.every(([id, url]) => {
    const sources = specification.sources.filter((source) => source?.id === id);
    const [source] = sources;
    if (
      sources.length !== 1 ||
      source?.kind !== 'official' ||
      source.url !== url ||
      typeof source.documentVersion !== 'string' ||
      !source.documentVersion
    )
      return false;
    if (id === 'kalshi-market' || id === 'kalshi-series') {
      const updatedAt = parseKalshiUtcTimestamp(source.documentVersion);
      return (
        isMarketTime(source.retrievedAt) &&
        source.retrievedAt <= specification.receivedAt &&
        updatedAt !== null &&
        updatedAt <= source.retrievedAt
      );
    }
    // A reviewed document is dated only to the local day. The captured specification
    // supplies the receipt boundary on that day.
    return (
      source.retrievalTimeZone === 'America/Chicago' &&
      Boolean(parseKalshiUtcTimestamp(source.retrievedOn + 'T00:00:00Z')) &&
      source.retrievedOn <=
        new Intl.DateTimeFormat('en-CA', { timeZone: source.retrievalTimeZone }).format(
          specification.receivedAt,
        )
    );
  });
};

const hasRounding = (rounding, receivedAt) => {
  if (rounding?.decimalPlaces !== 2 || rounding.mode !== 'nearest') return false;
  if (rounding.halfway === 'unspecified') return rounding.source === null;
  const source = rounding.source;
  return (
    ['half-up', 'half-even'].includes(rounding.halfway) &&
    source?.kind === 'official' &&
    source.id === 'kalshi' &&
    /^https:\/\/(?:[a-z0-9-]+\.)*kalshi\.com\//i.test(source.url) &&
    typeof source.documentVersion === 'string' &&
    source.documentVersion.length > 0 &&
    isMarketTime(source.retrievedAt) &&
    source.retrievedAt <= receivedAt
  );
};

const hasContingencies = (rule) =>
  rule?.localMissingObservation === 'unknown_not_source_outage' &&
  rule.sourceAgencyDataUnavailable === 'contract_no_subject_to_exchange_review' &&
  rule.postExpirationRevisions === 'excluded_by_contract_terms' &&
  rule.outcomeReview === 'exchange_may_review_before_settlement' &&
  rule.indeterminateExpirationValue === 'exchange_determines_payout_under_rule_6_3_b' &&
  rule.settlementAuthority === 'official_finalized_kalshi_result';

/** Verify the closing calculation separately from order grids and trading readiness. */
export const verifySettlementRules = ({ contract, asOf }, { allowVerifiedFinal = false } = {}) => {
  const specification = contract?.specification;
  if (!isKalshiContract(contract) || !specification)
    return unavailable('unverified_market_specification');
  if (
    !isMarketTime(asOf) ||
    !isMarketTime(specification.receivedAt) ||
    specification.receivedAt > asOf ||
    specification.receivedAt < contract.startsAt ||
    (contract.receivedAt !== undefined &&
      (!isMarketTime(contract.receivedAt) ||
        contract.receivedAt < specification.receivedAt ||
        contract.receivedAt > asOf))
  )
    return unavailable('market_specification_not_available_at_cutoff');
  if (['disputed', 'amended'].includes(contract.status))
    return unavailable('awaiting_exchange_review');
  if (
    ['determined', 'finalized', 'settled'].includes(contract.status) &&
    !(allowVerifiedFinal && getKalshiOutcome(contract, asOf))
  )
    return unavailable('awaiting_verified_official_result');
  const timestamps = specification.timestamps;
  const target = parseDecimalUnits(specification.target?.value, 2);
  if (
    specification.version !== 'kalshi-market-spec-v1' ||
    specification.marketTicker !== contract.ticker ||
    specification.eventTicker !== contract.eventTicker ||
    specification.seriesTicker !== contract.seriesTicker ||
    !/^KXBTC15M-\d{2}[A-Z]{3}\d{6}$/.test(contract.eventTicker) ||
    !contract.ticker.startsWith(contract.eventTicker + '-') ||
    !/^KXBTC15M-\d{2}[A-Z]{3}\d{6}-\d{2}$/.test(contract.ticker) ||
    specification.target?.scale !== 2 ||
    target === null ||
    target !== parseDecimalUnits(String(contract.target), 2) ||
    timestamps?.opensAt !== contract.startsAt ||
    timestamps.closesAt !== contract.expiresAt
  )
    return unavailable('mismatched_market_specification');
  if (
    specification.currency !== 'USD' ||
    specification.timestampUnit !== 'unix-ms' ||
    specification.referenceSource?.id !== 'cf-brti' ||
    specification.referenceSource.kind !== 'official' ||
    specification.referenceSource.index !== 'BRTI' ||
    specification.referenceSource.agency !== 'CF Benchmarks' ||
    specification.referenceSource.unit !== 'USD/BTC' ||
    specification.comparison !== contract.comparison ||
    specification.tieResult !== 'YES' ||
    specification.outcomeRulesVerified !== true ||
    !hasSupportedKalshiSpecificationRuleText(specification) ||
    (contract.rulesPrimary !== undefined &&
      contract.rulesPrimary !== specification.ruleText.primary) ||
    (contract.rulesSecondary !== undefined &&
      contract.rulesSecondary !== specification.ruleText.secondary) ||
    !hasSources(specification) ||
    !hasContingencies(specification.contingency) ||
    !hasRounding(specification.rounding, specification.receivedAt)
  )
    return unavailable('unverified_settlement_rules');
  const verification = specification.verification;
  if (
    !['verified', 'incomplete', 'conflicting'].includes(verification?.status) ||
    !Array.isArray(verification.reasons) ||
    !verification.reasons.every((reason) => compatibleReasons.has(reason)) ||
    (verification.status === 'verified') !== (verification.reasons.length === 0) ||
    (verification.status === 'conflicting') !==
      verification.reasons.includes('contract_expiration_schedule_conflict')
  )
    return unavailable('conflicting_settlement_metadata');
  if (
    contract.startsAt % 900_000 !== 0 ||
    !matchesWindow(specification.referenceWindow, contract.startsAt) ||
    !matchesWindow(specification.closingWindow, contract.expiresAt) ||
    !isMarketTime(timestamps.expectedExpirationAt) ||
    timestamps.expectedExpirationAt < contract.expiresAt ||
    !isMarketTime(timestamps.latestExpirationAt) ||
    timestamps.latestExpirationAt < contract.expiresAt ||
    (timestamps.expirationAt !== null &&
      (!isMarketTime(timestamps.expirationAt) ||
        timestamps.expirationAt < contract.expiresAt ||
        timestamps.expirationAt > timestamps.latestExpirationAt)) ||
    (timestamps.settledAt !== null &&
      (!isMarketTime(timestamps.settledAt) ||
        timestamps.settledAt < contract.expiresAt ||
        timestamps.settledAt > specification.receivedAt)) ||
    specification.expirationRule?.timeZone !== 'America/New_York' ||
    specification.expirationRule.localTime !== '10:00:00' ||
    specification.expirationRule.sourceUrl !== terms ||
    specification.expirationRule.settlementDeadline !==
      'day_after_expiration_except_exchange_review'
  )
    return unavailable('unverified_settlement_window');
  // The current API can omit expiration_time. latest_expiration_time is an outer
  // limit and early expiration is possible. Never use that limit as the amendment deadline.
  const amendmentCutoffAt = hasSupportedKalshiSpecificationTimestamps(specification)
    ? timestamps.expirationAt
    : null;
  return { status: 'verified', reason: null, amendmentCutoffAt };
};
