/** @jest-environment node */
import { contextRow } from '../../../ContextualLearning/__tests__/Learning/helpers/contextRow';
import { fitContextFold } from '../../../ContextualLearning/utils/contextFit.utils';
import { trainingExamples } from '../../../ContextualLearning/utils/contextRows.utils';
import { walkForward } from '../../../ProbabilisticLearning/utils/walkForward.utils';
import { fitExpandedModel } from '../../utils/expandedModel.utils';
import { contextResearchKeys } from '../../utils/featureRegistry.utils';

const foldsFor = (rows) => {
  const { examples } = trainingExamples(rows, rows.at(-1).settledAt);
  return walkForward(examples);
};
const lastFold = (rows) => foldsFor(rows).at(-1);

it.each(['UP', 'DOWN'])(
  'flags excessive %s calls on the held-out block without redirecting them',
  (side) => {
    const opposite = side === 'UP' ? 'DOWN' : 'UP';
    const rows = Array.from({ length: 960 }, (_, i) => ({
      ...contextRow(i),
      direction: i % 5 < (i < 864 ? 3 : 2) ? side : opposite,
      features: { momentum_return1: i % 19, structuralRisk: i % 27 },
    }));
    const fold = lastFold(rows);
    const expanded = fitExpandedModel(fold);
    const original = fitContextFold(fold);
    for (const scores of [expanded.metrics.test, original.scores.base.test]) {
      expect(scores).toMatchObject({
        scored: 96,
        accuracy: 38 / 96,
        trainingUpRate: side === 'UP' ? 0.6 : 0.4,
        observedUpRate: side === 'UP' ? 38 / 96 : 58 / 96,
        predictedUpRate: side === 'UP' ? 1 : 0,
        upRateGap: { blocks: 12, estimate: (side === 'UP' ? 58 : -58) / 96 },
        baselines: {
          alwaysUpAccuracy: side === 'UP' ? 38 / 96 : 58 / 96,
          alwaysDownAccuracy: side === 'UP' ? 58 / 96 : 38 / 96,
          coinBrier: 0.25,
        },
      });
      expect(scores.baselines.trainingRateBrier).toBeCloseTo((38 * 0.4 ** 2 + 58 * 0.6 ** 2) / 96);
      expect(scores.warnings).toEqual([
        'excess_' + side.toLowerCase(),
        'worse_than_always_' + opposite.toLowerCase(),
        'worse_than_coin',
      ]);
    }

    // A genuinely one-sided outcome block needs no balancing. The constant
    // training rate can still score a better Brier loss on those same calls.
    for (const row of fold.test) row.outcome = side;
    const revised = fitExpandedModel(fold);
    expect(revised.model).toEqual(expanded.model);
    expect(revised.metrics.test).toMatchObject({
      accuracy: 1,
      upRateGap: { estimate: 0 },
      warnings: ['worse_than_training_rate'],
    });
    expect(fitContextFold(fold).models).toEqual(original.models);
  },
);

it('compares only issued calls and leaves empty tests without a baseline verdict', () => {
  const fold = lastFold(
    Array.from({ length: 576 }, (_, i) => ({
      ...contextRow(i),
      features: { momentum_return1: i % 2 },
    })),
  );
  for (const row of fold.test) row.features.momentum_return1 = row.outcome === 'UP' ? 0 : null;
  const scores = () => [fitExpandedModel(fold).metrics.test, fitContextFold(fold).scores.base.test];
  for (const test of scores()) {
    expect(test).toMatchObject({
      scored: 48,
      accuracy: 0,
      observedUpRate: 1,
      predictedUpRate: 0,
      baselines: { alwaysUpAccuracy: 1, alwaysDownAccuracy: 0, trainingRateBrier: 0.25 },
    });
    expect(test.warnings).toContain('worse_than_training_rate');
    expect(test.warnings).not.toContain('worse_than_always_down');
  }
  for (const row of fold.test) row.features.momentum_return1 = null;
  for (const test of scores())
    expect(test).toMatchObject({
      scored: 0,
      predictedUpRate: null,
      observedUpRate: null,
      upRateGap: { estimate: null, interval: null },
      baselines: {
        alwaysUpAccuracy: null,
        alwaysDownAccuracy: null,
        coinBrier: null,
        trainingRateBrier: null,
      },
      warnings: [],
    });
});

it('keeps the expanded search closed at 480 examples even with 277 varying inputs', () => {
  const rows = Array.from({ length: 480 }, (_, i) => ({
    ...contextRow(i),
    features: Object.fromEntries(contextResearchKeys.map((key, j) => [key, (i + j) % 17])),
  }));
  expect(contextResearchKeys).toHaveLength(277);
  const fold = lastFold(rows);
  expect(Object.values(fold.periods).map(({ count }) => count)).toEqual([190, 94, 94, 96]);
  expect(fitExpandedModel(fold)).toMatchObject({
    reason: 'insufficient_split_support',
    required: 576,
  });
  const { models } = fitContextFold(fold);
  expect(models.G.columns).toHaveLength(17);
  expect(models.pressure.columns).toHaveLength(19);
});

it('relearns support, centers and scales only when a new measurement reaches training', () => {
  const rows = Array.from({ length: 1152 }, (_, i) => ({
    ...contextRow(i),
    features: { momentum_return1: i % 7, context_trendMature: i < 670 ? null : i % 2 },
  }));
  const folds = foldsFor(rows);
  expect(folds.map((fold) => fold.training.length)).toEqual([670, 766, 862]);
  const [first, ...later] = folds.map(fitExpandedModel);
  expect(first.metrics.eligible).toBe(1);
  expect(first.model.columns.map(({ key }) => key)).toEqual(['momentum_return1']);
  for (const [i, { metrics, model }] of later.entries()) {
    const missing = 670 / folds[i + 1].training.length;
    expect(metrics.eligible).toBe(3);
    expect(model.columns.find((column) => !column.missingFlag)).toMatchObject({
      key: 'context_trendMature',
      center: 0.5,
      scale: 0.5,
    });
    expect(model.columns.find((column) => column.missingFlag)).toMatchObject({
      key: 'context_trendMature',
      center: missing,
      scale: Math.sqrt(missing * (1 - missing)),
    });
  }
});
