/** @jest-environment node */
import { auditIndependence } from '../../utils/independenceAudit.utils';
import { evaluateShadows } from '../../utils/independenceExperiments.utils';
import { describeCalls, measureAgreement } from '../../utils/predictionAgreement.utils';
import { fitArchive, requiredExamples } from '../../utils/pretraining.utils';

const call = (v2Direction, probabilityUp, outcome, index = 0) => ({
  v2Direction,
  probabilityUp,
  outcome,
  v2Version: 'incumbent',
  startsAt: index * 900000,
  direction: probabilityUp === null ? null : probabilityUp >= 0.5 ? 'UP' : 'DOWN',
});

it('counts one pair per issued comparison, separates unscored calls and preserves skips', () => {
  const calls = describeCalls([
    call('UP', 0.5, 'UP'),
    call('DOWN', 0.4, 'UP', 1),
    call('UP', 0.45, 'UP', 2),
    call('DOWN', 0.525, 'UP', 3),
    call('UP', 0.55, null, 4),
    call(null, 0.8, 'UP', 5),
    call('DOWN', null, 'DOWN', 6),
  ]);
  expect(calls).toMatchObject({
    shared: 5,
    scored: 4,
    unscored: 1,
    identical: 3,
    opposing: 2,
    v2Up: 3,
    v3Up: 3,
    agreement: 0.6,
    disagreement: 0.4,
    expected: 0.52,
    bothCorrect: 1,
    bothIncorrect: 1,
    v2Only: 1,
    v3Only: 1,
    probabilities: { issued: 6, scored: 5, min: 0.4, max: 0.8 },
    v3OnlyIssued: 1,
    byV3Confidence: {
      '[50,52.5)': { shared: 1 },
      '[52.5,55)': { shared: 1 },
      '[55,60)': { shared: 2 },
      '[60,100]': { shared: 1 },
    },
  });
  expect(calls.kappa).toBeCloseTo(1 / 6);
  expect(measureAgreement([]).agreement).toBeNull();
  expect(measureAgreement([call('UP', 0.51, 'DOWN')]).kappa).toBeNull();
  expect(measureAgreement([call('UP', 0.1, 'DOWN'), call('DOWN', 0.8, 'UP')]).kappa).toBe(-1);
});

it('ranks only opposite outcomes with the same incumbent side and version, counting ties halfway', () => {
  const rows = [
    call('UP', 0.55, 'UP'),
    call('UP', 0.55, 'DOWN', 1),
    call('UP', 0.54, 'DOWN', 2),
    call('DOWN', 0.6, 'DOWN', 3),
    { ...call('UP', 0.6, 'DOWN', 4), v2Version: 'older' },
  ];
  expect(describeCalls(rows).conditionalRanking).toMatchObject({
    auc: 0.75,
    jackknifeInterval: null,
    strata: { 'incumbent/UP': { pairs: 2, concordant: 1.5 } },
  });
});

const archive = Array.from({ length: requiredExamples + 4 }, (_, i) => {
  const startsAt = (2_000_000 + i) * 900_000;
  return {
    category: 'reconstructed',
    startsAt,
    decisionAt: startsAt - 60_000,
    expiresAt: startsAt + 900_000,
    settledAt: startsAt + 910_000,
    outcome: i % 2 ? 'UP' : 'DOWN',
    features: {
      chart_ema9Change: Math.cos(i),
      chart_ema9Acceleration: Math.sin(i),
      chart_obvChange: i % 5,
      chart_vwapDistance: i % 7,
    },
    market:
      i === requiredExamples
        ? null
        : {
            features: { return1: Math.sin(i), volume: i % 3 },
            momentum: i === requiredExamples + 1 ? null : 'DOWN',
            reversion: 'UP',
          },
    v2Direction: i % 3 ? 'UP' : 'DOWN',
    v2Version: i < requiredExamples ? 'legacy' : 'current',
  };
});
const asOf = archive.at(-1).settledAt;
const { artifact } = fitArchive(archive, asOf);
const evidence = {
  asOf,
  model: { ...artifact, asOf },
  archive: { reviewed: archive.length, observations: archive },
  live: [],
};

it('reproduces the actual fit, scores the same held-out rows, and keeps late outcomes out of training', () => {
  const { historical, fit, prospective } = auditIndependence(evidence, true);
  expect(fit.decisionFreeRefitExact).toBe(true);
  expect(fit.trainingUp + fit.trainingDown).toBe(artifact.trainingExamples);
  expect(historical.byPeriod.test.shared).toBe(96);
  expect(historical.byIncumbent.current.shared).toBe(4);
  expect(historical.heldOut.shadows).toMatchObject({ considered: 100, unavailable: 2, paired: 98 });
  for (const scores of Object.values(historical.heldOut.shadows.methods))
    expect(scores.scored).toBe(98);
  expect(prospective.shared).toBe(0);
  const changed = archive.map((row) =>
    row.startsAt < historical.ledger[0].startsAt
      ? row
      : {
          ...row,
          outcome: 'DOWN',
          v2Direction: 'UP',
          features: { ...row.features, path_chart: -1, pattern_direction: 1 },
        },
  );
  const replay = auditIndependence({ ...evidence, archive: { observations: changed } }, true);
  expect(replay.fit.raw).toEqual(fit.raw);
  historical.ledger.forEach(({ predictions, logit, effects }, i) => {
    const second = replay.historical.ledger[i].predictions;
    expect(predictions.A).toBe(predictions.B);
    expect(second.A).toBe(predictions.A);
    expect(second.C).toBe(predictions.C);
    expect(artifact.intercept + effects.reduce((sum, x) => sum + x.contribution, 0)).toBeCloseTo(
      logit,
      12,
    );
  });
});

it('includes pattern skips only in the independent five-model comparison', () => {
  const predictions = { A: 0.55, B: 0.55, C: 0.25, D: 'DOWN', E: 'UP', matchedRefit: 0.51 };
  const summary = evaluateShadows([
    { outcome: 'UP', predictions: { ...predictions, incumbent: 'UP' } },
    { outcome: 'DOWN', predictions: { ...predictions, incumbent: null } },
    { outcome: null, predictions: { ...predictions, incumbent: 'DOWN' } },
  ]);
  expect(summary).toMatchObject({
    paired: 1,
    unscored: 1,
    unavailable: 1,
    methods: { C: { correct: 0, scored: 1 } },
    includingIncumbentSkips: { C: { correct: 1, scored: 2 } },
  });
});

it('keeps a prepublication native packet out of both the original test and live issues', () => {
  const startsAt = archive.at(-1).startsAt + 2_700_000;
  const prepublication = [
    {
      ...archive.at(-1),
      startsAt,
      decisionAt: startsAt - 60_000,
      expiresAt: startsAt + 900_000,
      settledAt: startsAt + 910_000,
      stage: 'prepublication',
      direction: null,
      artifactId: null,
    },
  ];
  const report = auditIndependence({
    ...evidence,
    asOf: startsAt + 2_000_000,
    model: { ...evidence.model, publishedAt: startsAt + 1_000_000 },
    prepublication,
  });
  expect(report.historical.prepublication.shared).toBe(1);
  expect(report.historical.byIncumbent.current.shared).toBe(4);
  expect(report.historical.includingPrepublicationByVersion.current.shared).toBe(5);
  expect(report.prospective.shared).toBe(0);
  expect(prepublication[0].direction).toBeNull();
});

it('fails closed when the stored fit cannot be reproduced or the manifest repeats a round', () => {
  expect(() =>
    auditIndependence({ ...evidence, model: { ...evidence.model, asOf: undefined } }),
  ).toThrow('training policy');
  expect(() =>
    auditIndependence({ ...evidence, model: { ...evidence.model, intercept: 4 } }),
  ).toThrow('refit differs');
  expect(() =>
    auditIndependence({ ...evidence, archive: { observations: [...archive, archive[0]] } }),
  ).toThrow('chronological split');
});
