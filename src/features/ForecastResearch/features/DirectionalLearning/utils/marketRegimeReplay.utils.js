import {
  analyzeMarketRegime,
  createMarketRegimeTracker,
  applyRegimePressure,
} from '@/features/Forecasting/features/MarketRegime/utils/marketRegime.utils';
import { SUPERTREND_WARMUP_BARS } from '@/features/Forecasting/features/MarketRegime/utils/regimeIndicators.config';
import { replayRegimeOpening } from '@/features/Forecasting/features/RoundForecast/utils/regimeOpening.utils';
import {
  isNextRoundCutoff,
  matchesOpeningGuardIncumbent,
} from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { readRoundAssessmentTrajectory } from '../../EventDatasets/utils/roundMonitoringEvaluation.utils';
import { readRoundReversalPoint } from '../../EventDatasets/utils/roundReversalReplay.utils';
import { REGIME_ABLATIONS, REGIME_TRIALS } from './marketRegimeTrials.config';
import { evaluateRegimeFolds } from './marketRegimeEvaluation.utils';

export const readRegimeMonitoring = (opening, assessments, asOf) => {
  const coverage = {
    acceptedAssessments: 0,
    excludedAssessments: 0,
    duplicateAssessments: 0,
    conflictingTrajectories: 0,
  };
  const checks = readRoundAssessmentTrajectory({ opening, assessments }, asOf, coverage);
  const usable = checks.map(readRoundReversalPoint).filter((item) => item.status !== 'unavailable');
  const { startsAt, expiresAt } = opening.round;
  const times = [startsAt, ...usable.map((item) => item.issuedAt), expiresAt];
  // Match the journal's one-minute coverage rule. Silence in a gap cannot
  // establish that the monitor missed a reversal.
  const covered = times.every((time, i) => !i || time - times[i - 1] <= 60_000);
  const middle = usable.find(
    (item) =>
      Number.isFinite(item.adverseProbability) &&
      item.issuedAt >= startsAt + 420_000 &&
      item.issuedAt < startsAt + 480_000,
  );
  const sale = checks.find(
    (item) =>
      item.thesis.guidance === 'CONSIDER_EARLY_SALE' &&
      item.issuedAt < item.thesis.guidanceValidUntil &&
      readRoundReversalPoint(item).status === 'confirmed-reversal',
  );
  return {
    covered,
    warning: usable.some((item) => ['weakening', 'confirmed-reversal'].includes(item.status)),
    reversal: usable.some((item) => item.status === 'confirmed-reversal'),
    earlySale: Boolean(sale),
    earlySaleLeadMs: sale ? expiresAt - sale.issuedAt : null,
    adverseProbability: middle?.adverseProbability ?? null,
  };
};

const getHistoryIndex = (bars) => {
  const index = new Map();
  let consecutive = 0;
  let availableAt = 0;
  let last = 0;
  for (const bar of bars) {
    if (
      bar.endAt <= last ||
      bar.endAt - bar.startAt !== 60_000 ||
      !Number.isSafeInteger(bar.availableAt) ||
      bar.availableAt < bar.endAt
    )
      throw new Error('Supply time-ordered minute candles and valid receipt times.');
    if (bar.startAt !== last) {
      consecutive = 0;
      availableAt = 0;
    }
    last = bar.endAt;
    availableAt = Math.max(availableAt, bar.availableAt);
    index.set(last, { price: bar.close, consecutive: ++consecutive, availableAt });
  }
  return index;
};

const excludeReason = ({ technical }, index, reconstructed) => {
  const { anchor, series, decisionAt } = technical;
  const minute = index.get(anchor.eventAt);
  if (series.construction !== 'native-minutes' || !minute || anchor.eventAt > decisionAt)
    return 'missingMinute';
  if (!reconstructed && minute.availableAt > decisionAt) return 'unavailableAtCutoff';
  if (anchor.price !== minute.price) return 'revisedClose';
  if (minute.consecutive < SUPERTREND_WARMUP_BARS) return 'warming';
  return null;
};

const trials = [
  ...Object.entries(REGIME_TRIALS),
  ...REGIME_ABLATIONS.map((omit) => [omit, { omit }]),
];

// An older comparison without a minute sample can still use the separate
// receipt cache. Never substitute a different history for a damaged sample.
export const readRegimeMinutes = (item, opening, hash) => {
  if (!item) return null;
  const comparison = JSON.parse(item.comparison);
  if (!Object.hasOwn(comparison, 'regimeMinutes')) return null;
  const { round, technical, decision } = opening;
  if (
    item.opening_hash !== hash ||
    item.issued_at < decision.issuedAt ||
    !isNextRoundCutoff(round, item.issued_at) ||
    comparison.roundKey !== round.key ||
    !matchesOpeningGuardIncumbent(comparison, technical) ||
    !Array.isArray(comparison.regimeMinutes)
  )
    return [];
  return comparison.regimeMinutes;
};

const scoreTrial = (row, name, current) => {
  if (!current) return;
  const call = replayRegimeOpening(row.technical, current);
  if (!['UP', 'DOWN'].includes(call?.side)) return;
  row.calls[name] = call.side;
  if (name === 'standard') {
    row.regime = current.regime;
    row.readings = current.readings;
    row.crisis = current.crisis;
  }
};

const replaySavedMinutes = (row) => {
  const { technical, regimeMinutes, cutoff } = row;
  if (
    !regimeMinutes.length ||
    technical.series.construction !== 'native-minutes' ||
    (technical.marketRegime && technical.marketRegime.barCount !== regimeMinutes.length)
  )
    return 'invalidSample';
  if (regimeMinutes.length < SUPERTREND_WARMUP_BARS) return 'warming';
  const bars = [];
  for (const tuple of regimeMinutes) {
    if (!Array.isArray(tuple) || tuple.length !== 6) return 'invalidSample';
    const [startAt, availableAt, open, high, low, close] = tuple;
    if (availableAt > cutoff) return 'unavailableAtCutoff';
    bars.push({ startAt, endAt: startAt + 60_000, availableAt, open, high, low, close });
  }
  for (const [name, config] of trials) {
    const { current } = analyzeMarketRegime({
      bars,
      cutoff,
      pressure: technical.marketPressure,
      config,
    });
    if (!current || current.barCount !== bars.length) return 'invalidSample';
    scoreTrial(row, name, current);
  }
  return null;
};

// Stream in event order and freeze the readings at the original observed
// close. Late receipts disqualify the entire contiguous history in strict
// mode. The explicitly separate diagnostic assumes known closes at the
// minute boundary and is sensitive to revisions, even on a matching anchor.
const projectTrials = (rows, bars, reconstructed) => {
  const selected = new Map(rows.map((row) => [row.technical.anchor.eventAt, row]));
  if (!selected.size) return;
  const last = rows.reduce((end, row) => Math.max(end, row.technical.anchor.eventAt), 0);
  for (const [name, config] of trials) {
    const track = createMarketRegimeTracker(config);
    for (const bar of bars) {
      if (bar.endAt > last) break;
      const observation = reconstructed ? { ...bar, availableAt: bar.endAt } : bar;
      const snapshot = track(observation, null, observation.availableAt);
      const row = selected.get(bar.endAt);
      if (!row || !snapshot || snapshot.barCount < SUPERTREND_WARMUP_BARS) continue;
      const { technical, cutoff } = row;
      const current = applyRegimePressure(snapshot, technical.marketPressure, cutoff, config);
      scoreTrial(row, name, current);
    }
  }
};

export const replayRegimeHistory = (rows, bars, { reconstructed = false } = {}) => {
  const index = getHistoryIndex(bars);
  const excluded = {};
  const eligible = [];
  const cached = [];
  for (const row of rows) {
    const copy = { ...row, calls: { ...row.calls } };
    const saved = !reconstructed && row.regimeMinutes != null;
    const reason = saved ? replaySavedMinutes(copy) : excludeReason(row, index, reconstructed);
    if (reason) excluded[reason] = (excluded[reason] ?? 0) + 1;
    else {
      eligible.push(copy);
      if (!saved) cached.push(copy);
    }
  }
  projectTrials(cached, bars, reconstructed);
  const paired = eligible.filter((row) => trials.every(([name]) => row.calls[name]));
  excluded.unreplayable = eligible.length - paired.length;
  const versions = [...new Set(rows.map((row) => row.version))];
  return {
    provenance: reconstructed ? 'reconstructed-minute-closes' : 'original-receipts',
    examined: rows.length,
    excluded,
    paired: paired.length,
    savedMinutePairs: reconstructed ? 0 : paired.filter((row) => row.regimeMinutes != null).length,
    crisis: paired.filter((row) => row.crisis).length,
    byVersion: Object.fromEntries(
      versions.map((version) => [
        version,
        evaluateRegimeFolds(paired.filter((row) => row.version === version)),
      ]),
    ),
  };
};
