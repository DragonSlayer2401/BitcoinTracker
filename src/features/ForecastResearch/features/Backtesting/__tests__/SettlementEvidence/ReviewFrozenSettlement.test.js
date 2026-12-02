import { summarizeSettlementEvidence } from '../../utils/settlementEvidenceReview.utils';

const start = Date.UTC(2026, 8, 15);
const prediction = (probability, extra = {}) => ({
  available: probability !== null,
  call: probability === null || probability === 0.5 ? null : Number(probability > 0.5),
  probability,
  ...extra,
});
const checkpoint = (group, checkpointMinutes, side, current, probability) => ({
  windowStartAt: start + group * 900000,
  expiresAt: start + (group + 1) * 900000,
  ticker: 'contract-' + group,
  group,
  checkpointMinutes,
  target: 100,
  latencyMs: 300,
  outcome: side == null ? null : { side, price: side ? 102 : 98 },
  predictions: {
    currentSide: prediction(null, {
      available: true,
      call: current,
      referencePrice: current ? 105 : 98,
    }),
    zeroDrift: prediction(current ? 0.8 : 0.2, { low: 98, high: 102, mean: 100 }),
    production: prediction(probability),
  },
});
const review = (checkpoints, shadowPanels = []) =>
  summarizeSettlementEvidence({
    checkpoints,
    phase1Summary: { counts: { scheduled: checkpoints.length } },
    shadowPanels,
  });
const shadowRow = (row, probability) => ({
  ...row,
  comparison: {
    paired: probability !== null && row.predictions.production.available,
    prospective: probability !== null,
    directional: null,
    fallback: probability === null ? 'issued-incumbent' : null,
    shadow: {
      status: probability === null ? 'unavailable' : 'available',
      quality: 'joint-path',
      probabilityYes: probability,
      expectedSettlement: 101,
      settlementInterval: { nominalCoverage: 0.8, lower: 97, upper: 103 },
      reason: probability === null ? 'directional_cutoff_unmatched' : null,
    },
  },
});

test('compares issued settlement calls on common observations and keeps sparse intervals and repeated contracts in their own denominators', () => {
  const rows = [
    checkpoint(0, 12, 1, 0, 0.9),
    checkpoint(0, 9, 1, 0, 0.9),
    checkpoint(1, 9, 0, 0, 0.8),
    checkpoint(2, 6, 1, 1, 0.5),
    checkpoint(3, 3, 0, 1, null),
    checkpoint(4, 1, null, 0, 0.1),
  ];
  rows[4].predictions.zeroDrift.high = null;
  const { historicalBaselines: panel } = review(rows);
  const current = panel.paired.find(
    (pair) => pair.baseline === 'currentSide' && pair.candidate === 'production',
  );
  expect(current.pooled.accuracy).toMatchObject({
    rows: 3,
    groups: 2,
    baseline: { rowWeighted: 1 / 3, groupWeighted: 0.5 },
    candidate: { rowWeighted: 2 / 3, groupWeighted: 0.5 },
  });
  expect(current.pooled.brier).toMatchObject({
    rows: 0,
    baseline: { rowWeighted: null },
    candidate: { rowWeighted: null },
  });
  const probability = panel.paired.find(
    (pair) => pair.baseline === 'zeroDrift' && pair.candidate === 'production',
  );
  expect(probability.pooled.brier.rows).toBe(4);
  expect(probability.pooled.central80Coverage.rows).toBe(0);
  expect(probability.equalCheckpoint.brier).toEqual({
    supportedCheckpoints: 3,
    baseline: null,
    candidate: null,
  });
  expect(panel.losingSide.production.pooled).toMatchObject({
    knownCurrentSideAndOutcome: 5,
    pairedCalls: 3,
    calledAgainstCurrentSide: 3,
    rescuedWins: 2,
    introducedLosses: 1,
    unavailableCandidate: 1,
    abstainedCandidate: 1,
    unrescuedCurrentSideLosses: 1,
  });
  expect(panel.losingSide.production.byCheckpoint[1].byMargin.near).toMatchObject({
    scheduled: 2,
    introducedLosses: 1,
    rescuedWins: 1,
    signedMarginCounts: { below: 2 },
  });
  expect(panel.losingSide.production.byCheckpoint[2].byMargin.far).toMatchObject({
    scheduled: 1,
    abstainedCandidate: 1,
    signedMarginCounts: { above: 1 },
  });
  expect(panel.losingSide.production.byCheckpoint[3].byMargin.unknown.signedMarginCounts).toEqual({
    above: 1,
  });
});

test('keeps a retrospective shadow window separate from a window with only incumbent fallbacks', () => {
  const row = checkpoint(0, 9, 1, 0, 0.2);
  const {
    shadowPanels: [unavailable, issued],
  } = review(
    [row],
    [
      { window: { role: 'fallback' }, rows: [shadowRow(row, null)] },
      { window: { role: 'comparison-fixture' }, rows: [shadowRow(row, 0.9)] },
    ],
  );
  expect(unavailable.counts).toMatchObject({
    scheduled: 1,
    incumbentIssued: 1,
    prospectiveV2: 0,
    pairedProbabilities: 0,
    fallbacks: 1,
  });
  expect(unavailable.calibration).toMatchObject({
    scoredProbabilities: 0,
    expectedCalibrationError: null,
  });
  expect(unavailable.losingSide.pooled).toMatchObject({
    pairedCalls: 0,
    calledAgainstCurrentSide: 0,
    rescuedWins: null,
    introducedLosses: null,
  });
  expect(
    unavailable.paired.find((pair) => pair.baseline === 'production').pooled.brier,
  ).toMatchObject({ rows: 0, groups: 0, candidate: { rowWeighted: null } });
  expect(issued.counts).toMatchObject({ prospectiveV2: 1, pairedProbabilities: 1 });
  expect(issued.calibration.scoredProbabilities).toBe(1);
  const withDrift = issued.paired.find((pair) => pair.baseline === 'zeroDrift');
  expect(withDrift.pooled.central80Coverage).toMatchObject({
    rows: 1,
    candidate: { rowWeighted: 1 },
  });
  expect(withDrift.pooled.central80WidthUsd.candidate.rowWeighted).toBe(6);
  expect(
    issued.paired.find((pair) => pair.baseline === 'production').pooled.brier.candidate
      .groupWeighted,
  ).toBeCloseTo(0.01);
  expect(issued.losingSide.pooled).toMatchObject({
    pairedCalls: 1,
    rescuedWins: 1,
    introducedLosses: 0,
  });
});

test('preserves binary evidence when the settlement price is absent and excludes complete local windows from prospective coverage', () => {
  const row = checkpoint(0, 9, 1, 0, 0.8);
  row.outcome.price = null;
  const issue = shadowRow(row, 0.7);
  const reconstruction = shadowRow(checkpoint(1, 9, 1, 0, 0.8), 1);
  reconstruction.comparison.shadow.quality = 'complete-local-window';
  const {
    shadowPanels: [panel],
  } = review([row], [{ window: { role: 'fixture' }, rows: [issue, reconstruction] }]);
  expect(panel.counts.prospectiveV2).toBe(1);
  const metrics = panel.paired.find((pair) => pair.baseline === 'zeroDrift').pooled;
  expect(metrics.brier.rows).toBe(1);
  expect(metrics.accuracy.rows).toBe(1);
  expect(metrics.averageMaeUsd.rows).toBe(0);
  expect(metrics.central80Coverage.rows).toBe(0);
});

test('groups shadow probabilities into the five registered reliability bins and weights calibration error by scored calls', () => {
  const rows = [1, 0, 0, 1].map((side, group) => checkpoint(group, 9, side, 1, 0.75));
  const forecasts = [0.01, 0.19, 0.2, 1].map((probability, index) =>
    shadowRow(rows[index], probability),
  );
  const {
    shadowPanels: [panel],
  } = review(rows, [{ window: { role: 'fixture' }, rows: forecasts }]);
  const { bins, scoredProbabilities, expectedCalibrationError } = panel.calibration;
  expect(scoredProbabilities).toBe(4);
  expect(bins.map((bin) => bin.count)).toEqual([2, 1, 0, 0, 1]);
  expect(bins[0]).toEqual({
    lower: 0,
    upper: 0.2,
    count: 2,
    groups: 2,
    meanProbability: 0.1,
    observedAboveRate: 0.5,
  });
  expect(bins[2]).toMatchObject({
    count: 0,
    groups: 0,
    meanProbability: null,
    observedAboveRate: null,
  });
  expect(expectedCalibrationError).toBeCloseTo(0.25);
});
