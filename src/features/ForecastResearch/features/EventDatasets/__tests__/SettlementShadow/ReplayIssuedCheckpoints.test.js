/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildMarketBenchmarkReport } from '@/services/research/eventDatasets/marketBenchmarkReport.service';
import { loadEventDatasetSources } from '@/services/research/eventDatasets/eventDatasetSources.service';
import { createKalshiIngestionState } from '@/services/kalshi/ingestion/kalshiIngestionState.utils';
import { normalizeKalshiMarketEvidence } from '@/services/kalshi/ingestion/kalshiMarket.utils';
import { createKalshiRecordingStore } from '@/services/kalshi/recording/kalshiRecording.repository';
import { compareSettlementCheckpoint } from '../../utils/settlementShadow.utils';
import {
  getShadowEvidence,
  readShadowEvidence,
} from '../../../../../../../scripts/research/settlementShadowEvidence.mjs';
import {
  createMarketMetadata,
  createSeriesMetadata,
  createSpecifiedMarket,
  marketStart,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';

const minute = 60_000;
const close = marketStart + 15 * minute;
const first = close - 3 * minute;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const run = (script, ...args) =>
  execFileSync(
    process.execPath,
    [
      require.resolve('tsx/cli'),
      '--tsconfig',
      'jsconfig.json',
      '--conditions=react-server',
      `scripts/research/${script}.mjs`,
      ...args,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
  );
const recordMarket = async (directory) => {
  const raw = createMarketMetadata();
  const configuration = { freshnessMs: 5000 };
  const state = createKalshiIngestionState(configuration);
  let now = marketStart - 100;
  const writer = await createKalshiRecordingStore({ directory, now: () => now });
  const inputs = [
    { kind: 'series', receivedAt: now, rawPayload: createSeriesMetadata() },
    { kind: 'market', receivedAt: marketStart, rawPayload: raw },
    // This older provider response arrives after the correct opening level.
    {
      kind: 'market',
      receivedAt: marketStart + 1,
      rawPayload: {
        ...raw,
        updated_time: new Date(marketStart - 1000).toISOString(),
        floor_strike: 40000,
      },
    },
    {
      kind: 'benchmark-rest',
      receivedAt: first,
      resourcePath: '/cfbenchmarks/values?id=BRTI',
      rawPayload: JSON.stringify({
        data: { payload: [{ time: first - 1000, value: '50001.22' }] },
      }),
    },
    { kind: 'market', receivedAt: first + 1, rawPayload: { ...raw, floor_strike: 30000 } },
    {
      kind: 'market',
      receivedAt: close + 1000,
      rawPayload: {
        ...raw,
        status: 'finalized',
        result: 'yes',
        expiration_value: '50123.45',
        settlement_ts: new Date(close + 1000).toISOString(),
      },
    },
    { kind: 'capture-stopped', receivedAt: close + 2000 },
  ];
  try {
    for (const [index, input] of inputs.entries()) {
      now = input.receivedAt;
      await writer.append({
        schemaVersion: 'kalshi-market-recording-v1',
        configuration,
        ordinal: index + 1,
        input,
        normalized: state.apply(input),
      });
    }
  } finally {
    await writer.close();
  }
  return loadEventDatasetSources({ kalshiDirectories: [directory], synthetic: true });
};

const checkpoint = (minutes, delay = 0) => {
  const requestedAt = close - minutes * minute;
  const at = requestedAt + delay;
  return {
    ticker: createMarketMetadata().ticker,
    windowStartAt: marketStart,
    expiresAt: close,
    target: 50000,
    ruleVersion: 'kalshi-btc15m-brti-average-v1',
    checkpointMinutes: minutes,
    requestedAt,
    cutoffAt: at,
    issueAt: at,
    recordedAt: at,
    forecastId: 'issued-' + minutes,
    eventId: 'event-' + minutes,
    eventContentHash: digest('fixture event ' + minutes),
    snapshotHash: digest('fixture incumbent snapshot ' + minutes),
    replayStatus: 'matched',
    predictions: {
      production: {
        available: true,
        probability: 0.64,
        call: 1,
        modelVersion: 'issued-fixture',
        modelUsed: false,
        mean: 50002,
        low: 49950,
        high: 50050,
      },
    },
    outcome: { side: 1, price: 50123.45, recordedAt: close + 1000 },
  };
};
const buildPanel = (directory, startAt, endAt, sources, rows) =>
  buildMarketBenchmarkReport({
    directory,
    startAt,
    endAt,
    asOf: endAt + 60 * minute,
    synthetic: true,
    sources: { ...sources, inventory: [], events: [] },
    settlement: { rows },
    implementation: { gitCommit: 'fixture' },
  });

it('replays recorded checkpoints with only the direction, rule and prices knowable at the actual cutoff', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'settlement-shadow-'));
  if (
    path.dirname(path.resolve(root)) !== path.resolve(tmpdir()) ||
    !path.basename(root).startsWith('settlement-shadow-')
  )
    throw new Error('Invalid fixture cleanup path');
  const directory = (name) => path.join(root, name);
  const replay = (...args) =>
    run('settlement-shadow', directory('holdout'), directory('learning'), ...args);
  try {
    const sources = await recordMarket(directory('recording'));
    const original = sources.sources[0];
    const duplicate = [directory('recording'), directory('recording')];
    await expect(
      readShadowEvidence(
        duplicate,
        { sources: [original, { ...original, sourceId: original.sourceId + '-missing' }] },
        'synthetic-fixture',
      ),
    ).rejects.toThrow(/verified Kalshi capture/);
    await expect(
      readShadowEvidence(
        [directory('recording')],
        { sources: [original, original] },
        'synthetic-fixture',
      ),
    ).rejects.toThrow(/verified Kalshi capture/);
    buildPanel(
      directory('prior'),
      first - 86400000,
      first - 86400000,
      { sources: [], records: [], issues: [] },
      [],
    );
    buildPanel(directory('holdout'), close - 6 * minute, close - minute, sources, [
      checkpoint(6, 1),
      checkpoint(3),
      checkpoint(1),
    ]);
    run(
      'directional-learning',
      directory('prior'),
      '--holdout',
      directory('holdout'),
      '--output',
      directory('learning'),
    );
    const args = ['--kalshi-directory', directory('recording')];
    const report = JSON.parse(replay(...args, '--output', directory('shadow'), '--json'));
    const bytes = await readFile(directory('shadow/comparisons.jsonl'), 'utf8');
    const [late, matched, conflicting] = bytes
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(report.counts).toMatchObject({
      scheduled: 3,
      incumbentIssued: 3,
      matchedForecasts: 2,
      prospectiveShadow: 0,
      paired: 0,
      fallbacks: 3,
    });
    expect(report.comparisonsSha256).toBe(digest(bytes));
    expect(report.files['comparisons.jsonl']).toEqual({ rows: 3, sha256: digest(bytes) });
    expect(matched.contractRecordId).toEqual(expect.any(String));
    expect(matched.incumbent).toEqual(checkpoint(3).predictions.production);
    expect(matched.shadow).toMatchObject({
      reason: 'no_joint_path_model',
      probabilityYes: null,
      futureSampleCount: 60,
      observedSampleCount: 0,
      officialResult: null,
    });
    expect(matched.directional.forecastId).toBe(matched.shadow.forecastId);
    expect(matched).toMatchObject({
      source: 'offline-replay',
      fallback: 'issued-incumbent',
      paired: false,
      cutoff: first,
      probabilityDifference: null,
      sidesDisagree: null,
    });
    expect(late).toMatchObject({
      cutoff: close - 6 * minute + 1,
      directional: null,
      shadow: { reason: 'directional_cutoff_unmatched' },
    });
    expect(conflicting.shadow).toMatchObject({
      status: 'unavailable',
      reason: 'conflicting_contract_vintage',
    });
    expect(bytes).not.toContain('50123.45');
    expect(JSON.parse(replay('--json')).reasons).toEqual({
      contract_evidence_unavailable: 2,
      directional_cutoff_unmatched: 1,
    });
    expect(JSON.parse(replay(...args, '--json')).comparisonsSha256).toBe(report.comparisonsSha256);
    expect(() => replay(...args, '--output', directory('shadow'))).toThrow(/EEXIST/);
    expect(() => run('settlement-shadow', directory('prior'), directory('learning'))).toThrow(
      /identity or provenance/,
    );
    expect(() => replay('--kalshi-directory', directory('never-recorded'))).toThrow(
      /verified Kalshi capture/,
    );
    await appendFile(directory('learning/holdout-forecasts.jsonl'), ' ');
    expect(() => replay('--json')).toThrow();
    expect(await readFile(directory('shadow/comparisons.jsonl'), 'utf8')).toBe(bytes);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60000);

const marketReceipt = (offset, providerOffset = 0) => {
  const receivedAt = marketStart + offset;
  const raw = createMarketMetadata({
    updated_time: new Date(marketStart + providerOffset).toISOString(),
  });
  const market = normalizeKalshiMarketEvidence(raw, createSeriesMetadata(), receivedAt);
  return { id: 'receipt-' + offset, receivedAt, availableAt: receivedAt, normalized: { market } };
};

it.each([
  [
    'rule text',
    (market) => {
      market.specification.ruleText.secondary += ' Changed';
    },
  ],
  [
    'cent rounding',
    (market) => {
      market.specification.rounding.halfway = 'half-even';
    },
  ],
  [
    'closing window',
    (market) => {
      market.specification.closingWindow.startInclusive = true;
    },
  ],
  [
    'opening window',
    (market) => {
      market.specification.referenceWindow.endAt += 1000;
    },
  ],
])(
  'keeps a same-vintage %s conflict unavailable until a newer provider revision',
  (_name, revise) => {
    const original = marketReceipt(0);
    const revised = marketReceipt(1);
    revise(revised.normalized.market);
    expect(revised.normalized.market.ruleVersion).toBe(original.normalized.market.ruleVersion);
    const records = [original, revised, marketReceipt(2)];
    expect(getShadowEvidence({ records }, checkpoint(3))).toMatchObject({
      contract: null,
      evidenceReason: 'conflicting_contract_vintage',
    });
    records.push(marketReceipt(4, 3));
    expect(getShadowEvidence({ records }, checkpoint(3))).toMatchObject({
      contractRecordId: 'receipt-4',
      evidenceReason: null,
    });
  },
);

it.each(['finalOutcome', 'reportedResult'])(
  'keeps a %s followed by a stale active response unavailable',
  (field) => {
    const records = [marketReceipt(0), marketReceipt(1), marketReceipt(2)];
    records[1].normalized.market[field] = field === 'finalOutcome' ? { result: 'YES' } : 'yes';
    expect(getShadowEvidence({ records }, checkpoint(3))).toMatchObject({
      contract: null,
      evidenceReason: 'unusable_contract_vintage',
    });
  },
);

it('logs a weighted synthetic comparison, a standalone shadow, and mixed-provenance rejection', () => {
  const checkpointRow = checkpoint(1);
  const at = checkpointRow.cutoffAt;
  const provenance = 'synthetic-fixture';
  const snapshotId = digest('fixture frozen market');
  const instrument = { sourceId: 'cf-brti', instrument: 'BRTI', currency: 'USD', provenance };
  const forecast = {
    ...instrument,
    schemaVersion: 'directional-forecast-v1',
    status: 'issued',
    decisionAt: at,
    horizonSeconds: 60,
    snapshotId,
    anchor: {
      ...instrument,
      id: 'fixture index',
      price: 50000,
      eventAt: at,
      receivedAt: at,
      availableAt: at,
    },
    jointPath: {
      status: 'available',
      version: 'brti-joint-scenarios-v1',
      modelId: 'synthetic-brti-scenarios-v1',
      measure: 'synthetic-frequency',
      sourceId: 'cf-brti',
      unit: 'USD/BTC',
      snapshotId,
      decisionAt: at,
      horizonSeconds: 60,
      anchorId: 'fixture index',
      startAt: at + 1000,
      conditioning: [],
      scenarios: [
        [1, '50001'],
        [3, '49999'],
      ].map(([weight, price], i) => ({ id: 'case-' + i, weight, prices: Array(60).fill(price) })),
    },
  };
  const request = {
    checkpoint: checkpointRow,
    provenance,
    directionalForecast: forecast,
    forecastId: 'sha256:' + digest(JSON.stringify(forecast)),
    contract: createSpecifiedMarket({ roundingRuleEvidence: null }),
  };
  const paired = compareSettlementCheckpoint(request);
  expect(paired).toMatchObject({
    fallback: null,
    paired: true,
    sidesDisagree: true,
    shadow: { quality: 'synthetic-scenarios', probabilityYes: 0.25, probabilityNo: 0.75 },
    probabilityDifference: 0.25 - 0.64,
  });
  const missing = {
    ...checkpointRow,
    issueAt: null,
    cutoffAt: null,
    predictions: {
      production: {
        available: false,
        reason: 'checkpoint-not-recorded',
        call: null,
        probability: null,
      },
    },
  };
  expect(compareSettlementCheckpoint({ ...request, checkpoint: missing })).toMatchObject({
    cutoffBasis: 'scheduled-only',
    prospective: true,
    paired: false,
    fallback: null,
    probabilityDifference: null,
    shadow: { probabilityYes: 0.25 },
    incumbent: { available: false },
  });
  expect(
    compareSettlementCheckpoint({ ...request, provenance: 'original-recording' }),
  ).toMatchObject({
    paired: false,
    fallback: 'issued-incumbent',
    shadow: { reason: 'settlement_provenance_mismatch', probabilityYes: null },
  });
});
