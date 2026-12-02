import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import {
  assertEvaluationSchedule,
  classifyRoundOpening,
  getRecordedMomentum,
  resolveRoundOutcome,
} from './roundEvaluationEvidence.utils';

export { classifyRoundOpening, resolveRoundOutcome } from './roundEvaluationEvidence.utils';

const share = (total, count) => (count ? total / count : null);
const mean = (values) =>
  share(
    values.reduce((sum, value) => sum + value, 0),
    values.length,
  );
const sideOf = (outcome) => (outcome.result === 'yes' ? 'UP' : 'DOWN');
const matches = (records) => {
  const correct = records.filter((row) => row.side === row.result).length;
  return {
    n: records.length,
    correct,
    incorrect: records.length - correct,
    accuracy: share(correct, records.length),
  };
};

const byGroup = (records, field) => {
  const groups = new Map();
  for (const record of records) {
    const group = record[field];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(record);
  }
  return Object.fromEntries([...groups].map(([key, rows]) => [key, matches(rows)]));
};

const compareBaseline = (records, predict) => {
  const paired = records
    .map((record) => ({ ...record, baseline: predict(record) }))
    .filter((row) => row.baseline);
  const engine = matches(paired);
  const baseline = matches(paired.map((row) => ({ side: row.baseline, result: row.result })));
  const wins = paired.filter(
    (row) => row.side === row.result && row.baseline !== row.result,
  ).length;
  const losses = paired.filter(
    (row) => row.side !== row.result && row.baseline === row.result,
  ).length;
  return {
    n: paired.length,
    missing: records.length - paired.length,
    engineCorrect: engine.correct,
    baselineCorrect: baseline.correct,
    engineAccuracy: engine.accuracy,
    baselineAccuracy: baseline.accuracy,
    wins,
    losses,
    ties: paired.length - wins - losses,
    accuracyDifference: share(wins - losses, paired.length),
  };
};

// Sweep receipts in time order so a subsequent correction cannot change the
// forecast a prior-result baseline would actually have made at an opening.
const createPriorFinalizedBaseline = (rounds) => {
  const timeline = [];
  for (const row of rounds) {
    if (!row.outcomes?.length) continue;
    const times = new Set(row.outcomes.map((item) => item.availableAt));
    for (const conflict of row.conflicts ?? [])
      if (conflict.kind === 'reference') times.add(conflict.observedAt);
    const decision = row.opening.decision;
    if (decision?.reference) times.add(decision.reference.recordedAt ?? decision.issuedAt);
    for (const at of times) if (isMarketTime(at)) timeline.push({ at, row });
  }
  timeline.sort((a, b) => a.at - b.at);
  const verified = new Map();
  let cursor = 0;
  let newest = null;
  return (at) => {
    while (cursor < timeline.length && timeline[cursor].at <= at) {
      const event = timeline[cursor++];
      const start = event.row.opening.round.startsAt;
      const label = resolveRoundOutcome(event.row, event.at);
      if (label.status === 'verified') {
        verified.set(start, sideOf(label.outcome));
        if (newest === null || start > newest) newest = start;
      } else if (verified.delete(start) && newest === start) {
        newest = null;
        for (const key of verified.keys()) if (newest === null || key > newest) newest = key;
      }
    }
    return verified.get(newest) ?? null;
  };
};

const summarizePrices = (records) => {
  const errors = [];
  const intervals = [];
  const movements = [];
  for (const { opening, observedPrice, side } of records) {
    const { decision, technical } = opening;
    if (technical.series.sourceId === 'cf-brti') {
      const realized = observedPrice - technical.anchor.price;
      movements.push({ side, result: realized > 0 ? 'UP' : realized < 0 ? 'DOWN' : 'FLAT' });
      if (Number.isFinite(decision.expectedSettlement) && decision.expectedSettlement > 0)
        errors.push(decision.expectedSettlement - observedPrice);
      const range = decision.scenarioAverageRange;
      if (
        Number.isFinite(range?.lower) &&
        range.lower > 0 &&
        Number.isFinite(range.upper) &&
        range.upper >= range.lower
      )
        intervals.push(observedPrice >= range.lower && observedPrice <= range.upper);
    }
  }
  return {
    price: {
      brtiAnchorToOfficialAverage: {
        ...matches(movements),
        flat: movements.filter((row) => row.result === 'FLAT').length,
      },
      settlementDisplacement: {
        n: errors.length,
        meanErrorUsd: mean(errors),
        maeUsd: mean(errors.map(Math.abs)),
      },
      scenarioAverageRange: {
        n: intervals.length,
        covered: intervals.filter(Boolean).length,
        coverage: mean(intervals.map(Number)),
        nominalCoverage: null,
      },
    },
    calibration: {
      n: 0,
      brier: null,
      reason: 'The supported opening contracts issue a direction without a settlement probability.',
    },
  };
};

/** Score one frozen, consecutive UTC cohort at its observation cutoff. */
export const evaluateRoundOpenings = ({ rounds, asOf, priorRounds = [] }) => {
  if (!Array.isArray(rounds) || !Array.isArray(priorRounds))
    throw new Error('Supply a round schedule and evidence cutoff.');
  const history = [...priorRounds, ...rounds];
  assertEvaluationSchedule(history, asOf);
  const coverage = {
    issued: 0,
    missing: 0,
    missed: 0,
    incomplete: 0,
    invalid: 0,
    late: 0,
    legacy: 0,
    pass: 0,
  };
  const outcomes = { verified: 0, unresolved: 0, conflicting: 0, unmatched: 0 };
  const linkage = { opening_reference: 0, scheduled_contract: 0 };
  const scored = [];
  const legacy = [];
  const leads = [];
  const byMethod = new Map();
  const byIssueVersion = new Map();
  const priorFinalized = createPriorFinalizedBaseline(history);
  let flatPriceTieUps = 0;
  let singleObservationTieUps = 0;
  let rejectedTechnicalProposals = 0;
  for (const row of rounds) {
    const { opening } = row;
    const { round, decision, technical } = opening;
    const { status, side } = classifyRoundOpening(row, asOf);
    coverage[status]++;
    rejectedTechnicalProposals += (row.conflicts ?? []).filter(
      (item) =>
        item.kind === 'technical' && isMarketTime(item.observedAt) && item.observedAt <= asOf,
    ).length;
    const label = resolveRoundOutcome(row, asOf);
    outcomes[label.status]++;
    if (label.status === 'verified') linkage[label.linkage]++;
    if (status !== 'issued' && status !== 'legacy') continue;
    const isOriginal = status === 'issued';
    const reason = decision.reason ?? 'unspecified';
    const prior = isOriginal ? priorFinalized(decision.issuedAt) : null;
    if (isOriginal) {
      leads.push(round.startsAt - decision.issuedAt);
      byMethod.set(reason, (byMethod.get(reason) ?? 0) + 1);
      byIssueVersion.set(
        decision.schemaVersion,
        (byIssueVersion.get(decision.schemaVersion) ?? 0) + 1,
      );
      if (reason === 'flat_price_tie_up') flatPriceTieUps++;
      if (reason === 'single_observation_tie_up') singleObservationTieUps++;
    }
    if (label.status !== 'verified') continue;
    const record = {
      opening,
      side,
      result: sideOf(label.outcome),
      observedPrice: label.outcome.observedPrice,
      thesis: technical.thesis?.outlook ?? 'unspecified',
      scenario: technical.thesis?.scenario ?? 'unspecified',
      date: new Date(round.startsAt).toISOString().slice(0, 10),
      reason,
      prior,
      momentum: isOriginal ? getRecordedMomentum(technical) : null,
    };
    (isOriginal ? scored : legacy).push(record);
  }
  const { price, calibration } = summarizePrices(scored);
  return {
    scheduledRounds: rounds.length,
    coverage: {
      ...coverage,
      predictionCoverage: share(coverage.issued, rounds.length),
      resolvedIssued: scored.length,
      unresolvedIssued: coverage.issued - scored.length,
      flatPriceTieUps,
      singleObservationTieUps,
      rejectedTechnicalProposals,
      noUsablePriceRounds: coverage.issued === rounds.length ? 0 : null,
      possibleNoUsablePriceRounds: { minimum: 0, maximum: rounds.length - coverage.issued },
      missingPriceEvidence:
        'Opening gaps record absence of an issue without a verified missing-price cause.',
    },
    outcomes,
    linkage,
    issuesByMethod: Object.fromEntries(byMethod),
    issuesByVersion: Object.fromEntries(byIssueVersion),
    accuracy: matches(scored),
    byThesis: byGroup(scored, 'thesis'),
    byScenario: byGroup(scored, 'scenario'),
    byMethod: byGroup(scored, 'reason'),
    bySide: byGroup(scored, 'side'),
    byUtcDay: byGroup(scored, 'date'),
    issueTiming: {
      n: leads.length,
      minimumLeadMs: leads.length ? leads.reduce((a, b) => Math.min(a, b)) : null,
      meanLeadMs: mean(leads),
      maximumLeadMs: leads.length ? leads.reduce((a, b) => Math.max(a, b)) : null,
    },
    baselines: {
      alwaysUp: compareBaseline(scored, () => 'UP'),
      alwaysDown: compareBaseline(scored, () => 'DOWN'),
      priorFinalized: compareBaseline(scored, (row) => row.prior),
      recordedMomentum: compareBaseline(scored, (row) => row.momentum),
    },
    price,
    calibration,
    legacy: {
      issued: coverage.legacy,
      pass: coverage.pass,
      accuracy: matches(legacy),
      ...summarizePrices(legacy),
    },
  };
};
