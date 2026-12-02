import { backtestProtocol } from './backtestProtocol.utils.js';
import { estimatePairedGain } from './backtestUncertainty.utils.js';

const minutes = backtestProtocol.settlement.checkpointsMinutes;
const mean = (values) =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const grouped = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  return groups;
};
const frequencies = (values) =>
  Object.fromEntries([...grouped(values, (v) => v)].map(([key, items]) => [key, items.length]));
const isSide = (value) => value === 0 || value === 1;
const isProbability = (value) => Number.isFinite(value) && value >= 0 && value <= 1;
const brier = (probability, side) => (probability - side) ** 2;

const metricNames = [
  'accuracy',
  'brier',
  'logLoss',
  'averageMaeUsd',
  'central80Coverage',
  'central80WidthUsd',
];
const getScores = (prediction, outcome) => {
  if (!outcome || !prediction?.available) return {};
  const { call, probability, low, high } = prediction;
  const hasSide = isSide(outcome.side);
  const hasPrice = Number.isFinite(outcome.price);
  const hasProbability = hasSide && isProbability(probability);
  const clipped = Math.min(1 - 1e-6, Math.max(1e-6, probability));
  const hasInterval = hasPrice && Number.isFinite(low) && Number.isFinite(high) && high >= low;
  return {
    accuracy: hasSide && isSide(call) ? Number(call === outcome.side) : null,
    brier: hasProbability ? brier(probability, outcome.side) : null,
    logLoss: hasProbability ? -Math.log(outcome.side ? clipped : 1 - clipped) : null,
    averageMaeUsd:
      hasPrice && Number.isFinite(prediction.mean)
        ? Math.abs(prediction.mean - outcome.price)
        : null,
    central80Coverage: hasInterval ? Number(outcome.price >= low && outcome.price <= high) : null,
    central80WidthUsd: hasInterval ? high - low : null,
  };
};

// Intersect per metric. Two issued models can have a common probability but only one interval.
const pairedScores = (rows, baseline, candidate) => {
  const observations = rows.map((row) => ({
    group: row.group,
    baseline: getScores(row.predictions[baseline], row.outcome),
    candidate: getScores(row.predictions[candidate], row.outcome),
  }));
  return Object.fromEntries(
    metricNames.map((metric) => {
      const common = observations.filter(
        (row) => Number.isFinite(row.baseline[metric]) && Number.isFinite(row.candidate[metric]),
      );
      const groups = [...grouped(common, (row) => row.group).values()];
      const summarize = (name) => ({
        rowWeighted: mean(common.map((row) => row[name][metric])),
        groupWeighted: mean(groups.map((group) => mean(group.map((row) => row[name][metric])))),
      });
      return [
        metric,
        {
          rows: common.length,
          groups: groups.length,
          baseline: summarize('baseline'),
          candidate: summarize('candidate'),
        },
      ];
    }),
  );
};

const comparePair = (rows, baseline, candidate) => {
  const byCheckpoint = minutes.map((checkpointMinutes) => ({
    checkpointMinutes,
    metrics: pairedScores(
      rows.filter((row) => row.checkpointMinutes === checkpointMinutes),
      baseline,
      candidate,
    ),
  }));
  const equalCheckpoint = Object.fromEntries(
    metricNames.map((name) => {
      const supported = byCheckpoint
        .map(({ metrics }) => metrics[name])
        .filter((metric) => metric.groups > 0);
      return [
        name,
        {
          supportedCheckpoints: supported.length,
          baseline:
            supported.length === minutes.length
              ? mean(supported.map((metric) => metric.baseline.groupWeighted))
              : null,
          candidate:
            supported.length === minutes.length
              ? mean(supported.map((metric) => metric.candidate.groupWeighted))
              : null,
        },
      ];
    }),
  );
  return {
    baseline,
    candidate,
    pooled: pairedScores(rows, baseline, candidate),
    byCheckpoint,
    equalCheckpoint,
  };
};

const getLosingSide = (rows, candidate) => {
  const opportunities = rows.filter(
    (row) =>
      isSide(row.outcome?.side) &&
      row.predictions.currentSide.available &&
      isSide(row.predictions.currentSide.call),
  );
  const calls = opportunities.filter(
    (row) => row.predictions[candidate]?.available && isSide(row.predictions[candidate].call),
  );
  const opposed = calls.filter(
    (row) => row.predictions[candidate].call !== row.predictions.currentSide.call,
  );
  const rescued = opposed.filter(
    (row) => row.predictions[candidate].call === row.outcome.side,
  ).length;
  const wrongCurrent = opportunities.filter(
    (row) => row.predictions.currentSide.call !== row.outcome.side,
  );
  return {
    scheduled: rows.length,
    knownCurrentSideAndOutcome: opportunities.length,
    pairedCalls: calls.length,
    groupsWithPairedCalls: new Set(calls.map((row) => row.group)).size,
    unavailableCandidate: opportunities.filter((row) => !row.predictions[candidate]?.available)
      .length,
    abstainedCandidate: opportunities.filter(
      (row) => row.predictions[candidate]?.available && !isSide(row.predictions[candidate].call),
    ).length,
    calledAgainstCurrentSide: opposed.length,
    actualCurrentSideLosses: wrongCurrent.length,
    rescuedWins: calls.length ? rescued : null,
    introducedLosses: calls.length ? opposed.length - rescued : null,
    unrescuedCurrentSideLosses: wrongCurrent.length - rescued,
    precisionOfOpposingCalls: opposed.length ? rescued / opposed.length : null,
  };
};

const getMargin = (row) => {
  const current = row.predictions.currentSide;
  const drift = row.predictions.zeroDrift;
  if (
    !current.available ||
    !Number.isFinite(row.target) ||
    !Number.isFinite(current.referencePrice)
  )
    return { band: 'unknown', side: 'unknown' };
  const distance = current.referencePrice - row.target;
  const side = distance === 0 ? 'atTarget' : distance > 0 ? 'above' : 'below';
  if (
    !drift.available ||
    !Number.isFinite(drift.high) ||
    !Number.isFinite(drift.low) ||
    drift.high <= drift.low
  )
    return { band: 'unknown', side };
  const halfWidth = (drift.high - drift.low) / 2;
  return { band: Math.abs(distance / halfWidth) <= 1 ? 'near' : 'far', side };
};

const summarizeCalls = (rows, candidate) => ({
  pooled: getLosingSide(rows, candidate),
  byCheckpoint: minutes.map((checkpointMinutes) => {
    const atCheckpoint = rows.filter((row) => row.checkpointMinutes === checkpointMinutes);
    const margins = grouped(atCheckpoint, (row) => getMargin(row).band);
    return {
      checkpointMinutes,
      ...getLosingSide(atCheckpoint, candidate),
      byMargin: Object.fromEntries(
        ['near', 'far', 'unknown'].map((band) => {
          const slice = margins.get(band) ?? [];
          return [
            band,
            {
              ...getLosingSide(slice, candidate),
              signedMarginCounts: frequencies(slice.map((row) => getMargin(row).side)),
            },
          ];
        }),
      ),
    };
  }),
});

const getIssueDelay = (rows) => {
  const delays = rows
    .filter((row) => row.predictions.production.available && Number.isFinite(row.latencyMs))
    .map((row) => row.latencyMs)
    .sort((a, b) => a - b);
  const percentile = (fraction) =>
    delays.length ? delays[Math.ceil(delays.length * fraction) - 1] : null;
  return {
    issued: delays.length,
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
    p99Ms: percentile(0.99),
  };
};

const getPrimaryGain = (rows, baseline, candidate) => {
  const sideGuard = baseline === 'currentSide';
  const scoreKey = sideGuard ? 'accuracy' : 'brier';
  const primary = rows.filter(
    (row) => row.checkpointMinutes === backtestProtocol.settlement.primary.checkpointMinutes,
  );
  const units = [...grouped(primary, (row) => row.group)].map(([group, scheduled]) => {
    const scored = scheduled
      .map((row) => ({
        candidate: getScores(row.predictions[candidate], row.outcome)[scoreKey],
        baseline: getScores(row.predictions[baseline], row.outcome)[scoreKey],
      }))
      .filter((scores) => Number.isFinite(scores.candidate) && Number.isFinite(scores.baseline));
    const loss = (name) =>
      mean(scored.map((scores) => (sideGuard ? 1 - scores[name] : scores[name])));
    return {
      id: String(group),
      startAt: Math.min(...scheduled.map((row) => row.windowStartAt)),
      endAt: Math.max(...scheduled.map((row) => row.expiresAt)),
      candidateLoss: loss('candidate'),
      baselineLoss: loss('baseline'),
    };
  });
  return estimatePairedGain(units, { target: sideGuard ? 'settlementSide' : 'settlement' });
};

const getShadowPrediction = ({ prospective, shadow }) => {
  const available =
    prospective &&
    shadow.status === 'available' &&
    shadow.quality !== 'complete-local-window' &&
    isProbability(shadow.probabilityYes);
  const interval =
    shadow.settlementInterval?.nominalCoverage === 0.8 ? shadow.settlementInterval : null;
  const probability = available ? shadow.probabilityYes : null;
  return {
    available,
    probability,
    call: probability == null || probability === 0.5 ? null : Number(probability > 0.5),
    mean: shadow.expectedSettlement,
    low: interval?.lower,
    high: interval?.upper,
  };
};

const getShadowCalibration = (rows) => {
  const binCount = backtestProtocol.gates.calibration.equalWidthBins;
  const scored = rows.filter((row) => isSide(row.outcome?.side) && row.predictions.v2.available);
  const byBin = grouped(scored, (row) =>
    Math.min(binCount - 1, Math.floor(row.predictions.v2.probability * binCount)),
  );
  const bins = Array.from({ length: binCount }, (_, index) => {
    const members = byBin.get(index) ?? [];
    return {
      lower: index / binCount,
      upper: (index + 1) / binCount,
      count: members.length,
      groups: new Set(members.map((row) => row.group)).size,
      meanProbability: mean(members.map((row) => row.predictions.v2.probability)),
      observedAboveRate: mean(members.map((row) => row.outcome.side)),
    };
  });
  const errorSum = bins.reduce(
    (sum, bin) =>
      bin.count ? sum + bin.count * Math.abs(bin.meanProbability - bin.observedAboveRate) : sum,
    0,
  );
  return {
    scoredProbabilities: scored.length,
    expectedCalibrationError: scored.length ? errorSum / scored.length : null,
    bins,
  };
};

const summarizeShadow = ({ window, rows: joined }) => {
  const rows = joined.map((row) => ({
    ...row,
    predictions: { ...row.predictions, v2: getShadowPrediction(row.comparison) },
  }));
  const scheduled = rows.length;
  const counts = {
    scheduled,
    groups: new Set(rows.map((row) => row.group)).size,
    officialLabels: rows.filter((row) => row.outcome).length,
    incumbentIssued: rows.filter((row) => row.predictions.production.available).length,
    exactDirectionalMatches: rows.filter((row) => row.comparison.directional).length,
    prospectiveV2: rows.filter((row) => row.predictions.v2.available).length,
    candidateOnly: rows.filter(
      (row) => row.predictions.v2.available && !row.predictions.production.available,
    ).length,
    pairedProbabilities: rows.filter(
      (row) => row.predictions.v2.available && row.predictions.production.available,
    ).length,
    fallbacks: rows.filter((row) => row.comparison.fallback === 'issued-incumbent').length,
    shadowOrFallbackAvailable: rows.filter(
      (row) => row.predictions.v2.available || row.comparison.fallback === 'issued-incumbent',
    ).length,
  };
  return {
    window,
    counts,
    unavailability: frequencies(
      rows.flatMap((row) => (row.comparison.shadow.reason ? [row.comparison.shadow.reason] : [])),
    ),
    paired: ['currentSide', 'zeroDrift', 'production'].map((baseline) =>
      comparePair(rows, baseline, 'v2'),
    ),
    losingSide: summarizeCalls(rows, 'v2'),
    primaryBrierGain: Object.fromEntries(
      ['zeroDrift', 'production'].map((baseline) => [
        baseline,
        getPrimaryGain(rows, baseline, 'v2'),
      ]),
    ),
    primarySideGuard: getPrimaryGain(rows, 'currentSide', 'v2'),
    calibration: getShadowCalibration(rows),
    leadTime: {
      value: null,
      reason: 'The checkpoint logs lack dense crossing and switch histories.',
    },
    inferenceLatency: {
      value: null,
      reason: 'Frozen comparisons do not contain timed inference spans.',
    },
  };
};

/** Reports describe already examined archives. Frozen Phase 1 summary fields preserve marginal denominators. */
export const summarizeSettlementEvidence = ({ checkpoints, phase1Summary, shadowPanels }) => ({
  historicalBaselines: {
    counts: phase1Summary.counts,
    marginal: {
      pooled: phase1Summary.pooled,
      byCheckpoint: phase1Summary.byCheckpoint,
      equalCheckpoint: phase1Summary.equalCheckpoint,
    },
    bySourceAndVersion: phase1Summary.bySourceAndVersion,
    sourceManifest: phase1Summary.manifest,
    outcomeSideCounts: frequencies(
      checkpoints.flatMap((row) =>
        isSide(row.outcome?.side) ? [row.outcome.side ? 'yes' : 'no'] : [],
      ),
    ),
    contractOutcomeSideCounts: frequencies(
      [
        ...grouped(
          checkpoints.filter((row) => isSide(row.outcome?.side)),
          (row) => row.ticker,
        ).values(),
      ].map(([row]) => (row.outcome.side ? 'yes' : 'no')),
    ),
    paired: [
      ['currentSide', 'production'],
      ['currentSide', 'zeroDrift'],
      ['zeroDrift', 'production'],
    ].map(([baseline, candidate]) => comparePair(checkpoints, baseline, candidate)),
    losingSide: Object.fromEntries(
      ['production', 'zeroDrift'].map((candidate) => [
        candidate,
        summarizeCalls(checkpoints, candidate),
      ]),
    ),
    incumbentIssueDelay: getIssueDelay(checkpoints),
    descriptivePrimaryBrierGain: getPrimaryGain(checkpoints, 'zeroDrift', 'production'),
  },
  shadowPanels: shadowPanels.map(summarizeShadow),
});
