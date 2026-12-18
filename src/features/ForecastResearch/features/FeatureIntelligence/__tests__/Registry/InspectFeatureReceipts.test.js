/** @jest-environment node */

import { createClient } from '@libsql/client';
import { gzipSync } from 'node:zlib';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createLiveChartSession } from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { analyzeMarketRegime } from '@/features/Forecasting/features/MarketRegime/utils/marketRegime.utils';
import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { buildContextForecast } from '@/features/Forecasting/features/ContextualForecast/utils/contextForecast.utils';
import { forecastPacket } from '@/services/research/probabilistic/forecast.service';
import { storeSource } from '@/services/research/probabilistic/receipts.repository';
import { createResearchRepository } from '@/services/research/research.repository';
import {
  insertContextSnapshot,
  decodeContextSnapshot,
  readTrainingInput,
  compactContext,
  replayContext,
} from '@/services/research/contextual/contextual.repository';
import {
  getFeatureRegistry,
  compactFeatureRegistry,
  restoreFeatureRegistry,
  archiveResearchKeys,
  v3ResearchKeys,
  contextResearchKeys,
  contextFeaturesForFit,
  featureGroups,
} from '../../utils/featureRegistry.utils';
import { trainingExamples } from '../../../ContextualLearning/utils/contextRows.utils';
import {
  trainContextModels,
  predictContextModels,
} from '../../../ContextualLearning/utils/contextModels.utils';
import { walkForward } from '../../../ProbabilisticLearning/utils/walkForward.utils';
import {
  observations,
  publication,
} from '../../../ContextualLearning/__tests__/Learning/helpers/contextRow';
import { fitExpandedModel } from '../../utils/expandedModel.utils';
import {
  CONTEXT_FAMILIES,
  CONTEXT_MODELS,
} from '../../../ContextualLearning/utils/contextModels.config';
import { BASELINE_FEATURES } from '../../../ProbabilisticLearning/utils/training.config';
import { allowedContextKeys } from '../../../ContextualLearning/utils/contextFit.utils';

jest.mock('server-only', () => ({}));
const round = getOpeningRound(Date.UTC(2026, 0, 1, 12, 15));
const end = round.startsAt - 60000;
const decisionAt = end + 1500;
const packetAt = (step = 1, phase = 0, reversal = false) => {
  const price = (i) =>
    reversal
      ? 50000 + i - 2 * Math.max(0, i - 355)
      : 50000 + step * i + 8 * Math.sin(i * 0.93 + phase);
  const minutes = Array.from({ length: 360 }, (_, i) => {
    const open = price(i - 1),
      close = price(i);
    return {
      time: end - (360 - i) * 60000,
      open,
      close,
      high: Math.max(open, close) + 1 + (i % 5) * 0.1,
      low: Math.min(open, close) - 1 - (i % 5) * 0.1,
      volume: 5 + (i % 4),
    };
  });
  const sourceId = 'coinbase-btc-usd';
  const marketData = {
    candles: minutes.slice(-60),
    candlesReceivedAt: end + 50,
    candlesAvailableAt: end + 100,
    structureHistory: {
      [sourceId]: { sourceId, minutes, receivedAt: end + 50, availableAt: end + 100 },
    },
  };
  const session = createLiveChartSession({ captureTrendPrices: true });
  const sample = session({ now: decisionAt, marketData });
  return {
    round,
    decisionAt,
    marketData,
    sample,
    observedPrices: session.getObservedPrices(),
    marketRegime: analyzeMarketRegime({ marketData, cutoff: decisionAt }).current,
    featureSchemaVersion: openingFeatureVersion,
    openingSamples: { brti: [], coinbase: [] },
  };
};
const receipt = (packet) => ({
  ...buildContextForecast(packet, 'T-60'),
  issuedAt: decisionAt + 1,
  predictions: {},
});
const keysOf = (rows) => rows.map((row) => row.key);
const asJson = (value) => JSON.parse(JSON.stringify(value));

it('distinguishes fresh bullish and bearish RSI divergences, missing pivots and changes of regime', () => {
  const read = (packet) => contextFeaturesForFit(asJson(receipt(packet)), asJson(packet));
  expect(read(packetAt())).toMatchObject({
    context_rsiBullishDivergence: 0,
    context_rsiBearishDivergence: 0,
    context_regimeTransition: 0,
  });
  expect(read(packetAt(1, 3.4)).context_rsiBearishDivergence).toBe(1);
  expect(read(packetAt(-1, 0.3)).context_rsiBullishDivergence).toBe(1);
  expect(read(packetAt(1, 0, true))).toMatchObject({
    context_regimeTransition: 1,
    context_rsiBullishDivergence: null,
    context_rsiBearishDivergence: null,
  });
});

it('round trips stored model views, keeps earlier full pages readable and shares static metadata', () => {
  const packet = packetAt();
  const row = receipt(packet);
  const native = forecastPacket(packet);
  const current = {
    receipt: { ...native, decisionAt, v2Direction: 'UP' },
    features: native.features,
    decisionAt,
  };
  const contextual = { features: contextFeaturesForFit(row, packet), decisionAt };
  const size = (page) => gzipSync(JSON.stringify(page), { level: 3 }).length;
  for (const options of [
    current,
    { ...current, archive: true },
    { ...contextual, name: 'G' },
    { ...contextual, name: 'expanded' },
  ]) {
    const page = getFeatureRegistry(options);
    expect(restoreFeatureRegistry(page)).toBe(page);
    const saved = compactFeatureRegistry(page);
    expect(size(saved)).toBeLessThan(size(page) / 2);
    expect(restoreFeatureRegistry(asJson(saved))).toEqual(asJson(page));
    expect(() => restoreFeatureRegistry({ ...saved, format: 'unknown' })).toThrow('Unsupported');
  }
  expect(restoreFeatureRegistry(compactFeatureRegistry(null))).toBeNull();
});

it('accounts for each serialized native and reconstructed input without fitting controls or labels', () => {
  const packet = packetAt();
  const actual = forecastPacket(packet);
  expect(actual.valid).toBe(true);
  const { rows, counts } = getFeatureRegistry({
    ...actual,
    features: { ...actual.features, outcome: 1 },
  });
  expect(keysOf(rows.filter((row) => row.calculated))).toEqual(Object.keys(actual.features).sort());
  expect(rows.filter((row) => row.status === 'visualization_only')).toHaveLength(6);
  expect(rows.filter((row) => row.trainingEligible).map((row) => row.key)).toEqual(v3ResearchKeys);
  expect(counts.calculated).toBe(Object.keys(actual.features).length);
  expect(counts.available).toBe(Object.values(actual.features).filter(Number.isFinite).length);
  const archived = getFeatureRegistry({
    archive: true,
    features: { ...actual.features, chart_anchorAgeSeconds: 12 },
    decisionAt,
    receipt: { ...actual, decisionAt, v2Direction: 'DOWN' },
  });
  expect(archived.rows.find((row) => row.key === 'reference_v2Direction')).toMatchObject({
    status: 'research_only',
    active: false,
    value: 'DOWN',
  });
  expect(archived.rows.find((row) => row.key === 'chart_anchorAgeSeconds')).toMatchObject({
    status: 'research_only',
    active: false,
    value: 12,
  });
  expect(keysOf(archived.rows.filter((row) => row.trainingEligible))).toEqual(archiveResearchKeys);
  expect(archived.counts.trainingEligible).toBe(4);
  expect(archived.rows.find((row) => row.key === 'trend_ema9')).toMatchObject({
    available: true,
    trainingEligible: false,
    active: false,
  });
  expect(featureGroups('pattern_bullishInteraction')).toEqual(
    expect.arrayContaining(['patterns', 'regime']),
  );
  expect(featureGroups('conflict_timeframes')).toEqual(
    expect.arrayContaining(['ema', 'timeframes']),
  );
  expect(featureGroups('context_remainingSeconds')).not.toContain('ema');
});

it('assigns stable identifiers and documented measurements to every checkpoint candidate', () => {
  const packet = packetAt();
  const current = receipt(packet);
  const features = contextFeaturesForFit(current, packet);
  expect(Object.keys(features)).toEqual(Object.keys(features).sort());
  for (const name of [...CONTEXT_MODELS, 'expanded']) {
    const { rows } = getFeatureRegistry({ name, features, decisionAt });
    expect(new Set(keysOf(rows)).size).toBe(rows.length);
    expect(keysOf(rows.filter((row) => row.trainingEligible))).toEqual(
      name === 'expanded' ? contextResearchKeys : [...new Set(allowedContextKeys(name))].sort(),
    );
    if (name === 'G') {
      expect(Object.keys(features)).toEqual(keysOf(rows.filter((row) => row.calculated)));
      for (const row of rows) {
        expect(row.key).toMatch(/^[a-zA-Z][a-zA-Z0-9_-]*$/);
        for (const key of [
          'name',
          'description',
          'category',
          'definition',
          'calculation',
          'source',
          'history',
          'timeframe',
          'units',
          'dataType',
          'normalization',
          'missingPolicy',
          'featureSchemaVersion',
          'dependencies',
        ])
          expect(row[key]?.length).toBeGreaterThan(0);
        if (row.trainingEligible) expect(row.models.length).toBeGreaterThan(0);
        expect(row.availableAt).toBe(row.available ? decisionAt : null);
      }
    }
  }
});

it('rebuilds missing frame and pattern products only from an aligned cutoff and leaves historical calls untouched', () => {
  const packet = packetAt();
  const current = receipt(packet);
  expect(current.features.conflict_timeframes).toBeNull();
  current.features.pattern_direction = 1;
  current.features.regime_bullish = 1;
  const frozen = JSON.stringify(current);
  const projected = contextFeaturesForFit(current, packet);
  expect(projected).toMatchObject({
    pattern_bullishInteraction: 1,
    context_remainingSeconds: 958.5,
  });
  expect(projected.trend_emaSpread5m).toEqual(expect.any(Number));
  expect(projected.conflict_timeframes).toBe(
    Number(projected.trend_emaSpread5m * current.features.trend_emaSpread < 0),
  );
  expect(
    contextFeaturesForFit(current, { ...packet, decisionAt: decisionAt + 1 }).trend_emaSpread5m,
  ).toBeNull();
  expect(
    contextFeaturesForFit({ ...current, clocks: { 60: { availableAt: decisionAt + 1 } } }, packet),
  ).toEqual({});
  expect(contextFeaturesForFit({ ...current, featureSchemaVersion: 'different' }, packet)).toEqual(
    {},
  );
  expect(
    contextFeaturesForFit(
      {
        ...current,
        direction: 'DOWN',
        events: { structuralBreak: true },
        features: { ...current.features, closingMove: -100 },
      },
      packet,
    ),
  ).toEqual(projected);
  expect(JSON.stringify(current)).toBe(frozen);
});

it('keeps the original and compressed receipts identical on every fitted input through a database round trip', async () => {
  const client = createClient({ url: ':memory:' });
  try {
    await createResearchRepository({ client, now: () => decisionAt }).initialize();
    const packet = packetAt();
    const current = receipt(packet);
    const inputKeys = [...BASELINE_FEATURES, ...Object.values(CONTEXT_FAMILIES).flat()];
    expect(Object.keys(compactContext(current).features)).toEqual(inputKeys);
    expect(inputKeys.every((key) => Object.hasOwn(current.features, key))).toBe(true);
    const sourceHash = await storeSource(client, packet);
    const options = { sourceHash, recordedAt: current.issuedAt };
    expect(await insertContextSnapshot(client, current, options)).toBe(true);
    expect(
      await insertContextSnapshot(
        client,
        { ...current, predictions: { G: { direction: 'DOWN' } } },
        options,
      ),
    ).toBe(false);
    const record = (
      await client.execute(
        'SELECT c.*,i.payload AS input,i.checksum FROM contextual_snapshots c JOIN contextual_training_inputs i ON c.content_hash=i.receipt_hash',
      )
    ).rows[0];
    const row = decodeContextSnapshot(record),
      compact = readTrainingInput(record);
    expect(row.predictions).toEqual({});
    expect(compact.features).toEqual(asJson(compactContext(current).features));
    expect(readTrainingInput({ ...record, content_hash: 'damaged' })).toBeNull();
    const research = contextFeaturesForFit(row, asJson(packet));
    const settledAt = round.expiresAt + 1;
    const dataset = trainingExamples([{ ...compact, direction: 'UP', settledAt }], settledAt);
    for (const key of inputKeys) {
      expect(dataset.examples[0].features[key]).toEqual(row.features[key]);
      expect(research[key]).toEqual(row.features[key]);
    }
    expect(research.context_trendDirection).toBe(row.technical.trend.direction);
    expect(archiveResearchKeys.some((key) => key in research)).toBe(false);
    expect(
      await client.execute('SELECT COUNT(*) AS count FROM probabilistic_training'),
    ).toMatchObject({ rows: [{ count: 0 }] });
  } finally {
    client.close();
  }
});

it('replays an expanded shadow prediction from an original candle packet and the same versioned fit', async () => {
  const client = createClient({ url: ':memory:' });
  try {
    await createResearchRepository({ client, now: () => decisionAt }).initialize();
    const examples = observations(576);
    const artifact = trainContextModels(examples, publication).artifact;
    const trainingRows = examples.map((row) => ({
      ...row,
      features: {
        momentum_return1: row.features.momentum_return1,
        context_trendDirection: row.direction === 'UP' ? 1 : -1,
      },
    }));
    const fold = walkForward(trainingExamples(trainingRows, publication).examples).at(-1);
    const { model } = fitExpandedModel(fold);
    expect(model.columns.map((column) => column.key)).toContain('context_trendDirection');
    artifact.checkpoints['T-60'].models.expanded = model;
    const artifactId = await storeSource(client, artifact);
    for (const step of [-12, 12]) {
      const packet = asJson(packetAt(step));
      const row = receipt(packet);
      expect(row.technical.trend.direction).toBe(Math.sign(step));
      const controls = predictContextModels(artifact, row);
      const { expanded, ...unchanged } = predictContextModels(asJson(artifact), row, packet);
      expect(unchanged).toEqual(controls);
      expect(expanded.direction).toBe(step < 0 ? 'DOWN' : 'UP');
      if (step < 0) continue;
      const sourceHash = await storeSource(client, packet);
      row.predictions = { ...unchanged, expanded };
      expect(
        await insertContextSnapshot(client, row, {
          sourceHash,
          artifactId,
          recordedAt: row.issuedAt,
        }),
      ).toBe(true);
      expect(await replayContext(client, row.startsAt, row.checkpoint)).toMatchObject({
        status: 'exact',
      });
    }
  } finally {
    client.close();
  }
});
