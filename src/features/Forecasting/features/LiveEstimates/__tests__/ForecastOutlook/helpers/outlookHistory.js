// Synthetic saved observations for inspecting disagreement, missing data and failures.
const cutoff = Date.UTC(2026, 10, 29, 12);
const ticker = 'KXBTC15M-FIXTURE';
const horizon = {
  horizonSeconds: 60,
  intervalSeconds: 15,
  status: 'issued',
  reasons: [],
  direction: 'down',
  modelId: 'fixture-direction',
  modelVersion: 'direction-fixture-1',
  calibrationStatus: 'calibrated',
  probabilities: { up: 0.22, neutral: 0.03, down: 0.75 },
  meanDisplacement: -3.1,
  expectedMagnitude: 6.5,
  uncertainty: { lower: -9, upper: 4 },
};
const frame = {
  intervalSeconds: 15,
  consecutiveBars: 40,
  regime: { direction: 'bearish', descriptors: ['retracement'] },
  pivots: [{ id: 'p1', kind: 'high', price: 60_035, status: 'confirmed' }],
  zones: [{ id: 'z1', side: 'support', lower: 60_007, upper: 60_010, status: 'active' }],
  patterns: [
    {
      id: 'pattern1',
      type: 'double-top',
      state: 'confirmed',
      bias: 'bearish',
      objectives: { bearish: 60_005 },
    },
  ],
  invalidations: [
    {
      hypothesisId: 'pattern1',
      kind: 'formation',
      rule: { kind: 'return-across-break', comparison: '>=', price: 60_039 },
    },
  ],
  hypotheses: [
    {
      id: 'pattern1',
      kind: 'formation',
      status: 'abstained',
      bias: 'bearish',
      supporters: ['momentum.rsi'],
      contradictions: ['spot.trades'],
      alignment: {
        momentum: 'supporting',
        volume: 'unavailable',
        spot: 'contradicting',
        futures: 'unavailable',
      },
    },
  ],
};
const incumbent = {
  available: true,
  modelId: 'fixture-baseline',
  modelVersion: 'baseline-fixture-1',
  probabilityYes: 0.8,
  probabilityNo: 0.2,
  expectedSettlement: 60_012,
  pressureAdjustments: [
    { sourceId: 'coinbase-btc-usd', percentagePoints: 2.45 },
    { sourceId: 'bybit-btcusdt', percentagePoints: -0.27 },
  ],
  settlementInterval: { lower: 59_995, upper: 60_040 },
};
const shadow = {
  status: 'available',
  modelUsed: 'fixture-joint-path',
  quality: 'synthetic-scenarios',
  calibrationStatus: 'fixture-only',
  probabilityYes: 0.45,
  probabilityNo: 0.55,
  expectedSettlement: 59_997,
  settlementInterval: { lower: 59_983, upper: 60_008 },
  observedSampleCount: 0,
  missingElapsedSampleCount: 0,
  futureSampleCount: 60,
};
const snapshot = {
  ticker,
  asOf: cutoff,
  position: {
    reference: { sourceId: 'cf-brti', price: 60_025, eventAt: cutoff - 1000, receivedAt: cutoff },
    target: 60_000,
    cushion: 25,
    side: 'UP',
    remainingMs: 60_000,
  },
  horizons: [
    horizon,
    {
      ...horizon,
      horizonSeconds: 120,
      intervalSeconds: 30,
      probabilities: null,
      probabilityReason: 'insufficient_calibration_support',
      calibrationStatus: 'unsupported',
    },
    {
      ...horizon,
      horizonSeconds: 300,
      intervalSeconds: 60,
      status: 'abstained',
      direction: null,
      reasons: ['opposing_active_patterns'],
      modelId: null,
      modelVersion: null,
      meanDisplacement: null,
      expectedMagnitude: null,
      uncertainty: null,
      probabilities: null,
      calibrationStatus: 'unsupported',
    },
  ],
  frames: [frame],
  settlement: {
    incumbent,
    shadow,
    sidesDisagree: true,
    disagreesWithPosition: false,
    shadowDisagreesWithPosition: true,
    directionDisagreements: { 60: { incumbent: true, shadow: false } },
  },
  feeds: [
    {
      sourceId: 'cf-brti',
      available: true,
      sourceAgeMs: 1000,
      receiptAgeMs: 0,
      reason: null,
      transportStatus: 'request_failed',
      transportObservedAt: cutoff,
    },
  ],
  versions: { directional: 'directional-forecast-v1' },
  quality: { acceptedObservations: 17 },
  coverage: { issued: 2, scheduled: 3 },
};
const record = {
  streamId: 'fixture-session',
  ticker,
  asOf: cutoff,
  previousAsOf: cutoff - 6000,
  latencyMs: 5,
  endToEndMs: 42,
  errorCode: null,
  snapshot,
  changes: [
    { kind: 'feed_status', subject: 'cf-brti', from: 'unavailable / stale_price', to: 'available' },
  ],
  omittedChanges: 0,
};
const stale = {
  ...snapshot,
  asOf: cutoff - 6000,
  position: {
    reference: null,
    side: null,
    cushion: null,
    target: 60_000,
    remainingMs: 66_000,
    reason: 'stale_price',
  },
  horizons: [],
  frames: [],
  coverage: { issued: 0, scheduled: 0 },
  feeds: [
    {
      sourceId: 'cf-brti',
      available: false,
      sourceAgeMs: 7000,
      receiptAgeMs: 0,
      reason: 'stale_price',
      transportStatus: 'unavailable',
      transportObservedAt: cutoff - 6000,
    },
  ],
  settlement: {
    incumbent,
    shadow: {
      status: 'unavailable',
      reason: 'no_joint_path_model',
      calibrationStatus: 'unavailable',
    },
    fallbackReason: 'no_joint_path_model',
  },
};

export const outlookHistory = {
  records: [
    record,
    {
      ...record,
      asOf: stale.asOf,
      snapshot: stale,
      previousAsOf: null,
      changes: [{ kind: 'initial', subject: 'Observation', from: null, to: 'first observation' }],
    },
    {
      ...record,
      asOf: stale.asOf - 6000,
      snapshot: null,
      errorCode: 'projection_failed',
      changes: [],
    },
  ],
  totals: {
    records: 3,
    errors: 1,
    issuedHorizons: 2,
    scheduledHorizons: 3,
    settlementIssued: 1,
    incumbentAvailable: 2,
  },
};
