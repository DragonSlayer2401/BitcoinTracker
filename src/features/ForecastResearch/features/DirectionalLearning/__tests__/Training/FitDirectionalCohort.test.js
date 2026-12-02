import { forecastBitcoinDirection } from '../../../../../Forecasting/features/TechnicalForecast/utils/directionalForecast.utils.js';
import {
  directionalFeatureGroups,
  directionalFeatureVersion,
  directionalLabelVersion,
} from '../../../../../Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import {
  evaluateDirectionalHoldout,
  evaluateDirectionalEventHoldout,
  trainDirectionalCohort,
  verifyDirectionalArtifactDigest,
  verifyDirectionalEventArtifactDigest,
} from '../../utils/directionalTraining.utils.js';

const cohort = {
  sourceId: 'cf-brti',
  instrument: 'BRTI',
  currency: 'USD',
  horizonSeconds: 60,
  featureVersion: directionalFeatureVersion,
  labelVersion: directionalLabelVersion,
  provenance: 'synthetic-fixture',
  datasetId: 'fixture',
};
const start = Date.UTC(2026, 1, 1);
const sample = (i, spacing = 4 * 3600000) => {
  const signal = (i % 3) - 1;
  const decisionAt = start + i * spacing;
  const anchor = {
    sourceId: cohort.sourceId,
    instrument: cohort.instrument,
    currency: 'USD',
    provenance: cohort.provenance,
    price: 50000,
    id: 'reference-' + i,
    recordingId: 'fixture-recording',
    eventAt: decisionAt,
    receivedAt: decisionAt,
    availableAt: decisionAt,
  };
  return {
    ...cohort,
    construction: 'index-seconds',
    intervalSeconds: 15,
    lookbackMs: 3600000,
    decisionAt,
    anchor,
    inputReason: null,
    conflictReasons: [],
    featureValues: {
      ...Object.fromEntries(
        Object.values(directionalFeatureGroups)
          .flat()
          .map((name) => [name, null]),
      ),
      regimeBias: signal,
      recentLegMove: -signal * 20,
      reversalBias: signal * 0.8,
      rsi: 50 + 15 * signal,
      spotFlowImbalance: signal,
    },
    labelAvailableAt: decisionAt + 660000,
    displacement: signal * 15,
    momentumDisplacement: -signal * 10,
  };
};
const train = (rows, datasetId = 'fixture') =>
  trainDirectionalCohort({ ...cohort, datasetId, rows });
const issueFeatures = ({
  datasetId: _datasetId,
  labelVersion: _labelVersion,
  labelAvailableAt: _labelAvailableAt,
  displacement: _displacement,
  momentumDisplacement: _momentumDisplacement,
  ...features
}) => features;

describe('Train and replay a contract-free directional cohort', () => {
  const rows = Array.from({ length: 75 }, (_, i) => sample(i));
  let run;
  beforeAll(() => {
    run = train(rows);
  });

  it('freezes chart, forward-only confirmation, mask calibration and deterministic JS inference', () => {
    const { artifact, report } = run;
    expect(artifact).toMatchObject({
      status: 'research',
      calibrationStatus: 'calibrated',
      modelVersion: 'directional-linear-stack-v1',
      trainingVersion: report.trainingVersion,
    });
    const folds = report.variants.combined.support.folds.filter((fold) => fold.issued);
    expect(folds.length).toBeGreaterThanOrEqual(2);
    for (const fold of folds)
      expect(fold.trainingCutoff + report.policy.embargoMs).toBeLessThan(fold.validation.startAt);
    expect(artifact.trainingCutoff + report.policy.embargoMs).toBeLessThan(
      report.split.calibrationStart,
    );
    expect(artifact.calibrationCutoff + report.policy.embargoMs).toBeLessThan(
      report.split.testStart,
    );
    expect(artifact.availableAt).toBeLessThan(report.split.testStart);
    expect(report.heldOut.candidate.probabilityRows).toBe(15);
    expect(report.heldOut.paired.rows).toBe(15);
    expect(report.heldOut.candidate.meanIntervalWidthUsd).toBeGreaterThanOrEqual(0);
    for (const i of [72, 74]) {
      const prediction = forecastBitcoinDirection(rows[i], JSON.parse(JSON.stringify(artifact)));
      expect(prediction.status).toBe('issued');
      expect(Math.sign(prediction.meanDisplacement)).toBe(
        -Math.sign(rows[i].featureValues.recentLegMove),
      );
      expect(
        Object.values(prediction.probabilities).reduce((total, p) => total + p, 0),
      ).toBeCloseTo(1, 12);
      expect(prediction.quantiles.p10).toBeLessThanOrEqual(prediction.quantiles.p50);
      expect(prediction.quantiles.p50).toBeLessThanOrEqual(prediction.quantiles.p90);
    }
    const changed = rows
      .map((row) =>
        row.decisionAt < report.split.testStart
          ? row
          : {
              ...row,
              displacement: 99,
              featureValues: { ...row.featureValues, rsi: -999 },
            },
      )
      .reverse();
    const replay = train(changed, 'different-complete-evaluation-manifest');
    expect(replay.artifact).toEqual(artifact);
    expect(replay.report.heldOut.candidate.displacementMaeUsd).not.toBe(
      report.heldOut.candidate.displacementMaeUsd,
    );
  });

  it('retains the later eligible confirmation when an earlier decision in its window conflicts', () => {
    const paired = rows.flatMap((row) => {
      const decisionAt = row.decisionAt + 60000;
      return [
        { ...row, conflictReasons: ['conflicting_regime'] },
        {
          ...row,
          decisionAt,
          labelAvailableAt: row.labelAvailableAt + 60000,
          anchor: {
            ...row.anchor,
            eventAt: decisionAt,
            receivedAt: decisionAt,
            availableAt: decisionAt,
          },
        },
      ];
    });
    const { artifact, report } = train(paired);
    expect(artifact).toMatchObject({ calibrationStatus: 'calibrated' });
    const { folds, confirmation } = report.variants.combined.support;
    const issued = folds.filter((fold) => fold.issued);
    expect(issued.length).toBeGreaterThanOrEqual(2);
    for (const fold of issued) {
      expect(fold.issued).toBe(fold.validation.rows);
      expect(fold.issued).toBe(fold.scheduled.blocks * 2);
    }
    expect(confirmation.rows).toBe(issued.reduce((sum, fold) => sum + fold.issued / 2, 0));
    expect(report.heldOut.candidate.issued).toBe(15);
  });

  it('scores a fixed boosted-tree comparator only after paired forward chart errors justify it', () => {
    const observations = Array.from({ length: 90 }, (_, index) => {
      const row = sample(index);
      return { ...row, momentumDisplacement: row.displacement };
    });
    const { report, artifact, evaluateHoldout, predictHoldout } = train(observations);
    expect(report.boosting.reason).toBeNull();
    expect(report.boosting.development.chartMaeUsd).toBeGreaterThan(
      report.boosting.development.momentumMaeUsd,
    );
    expect(report.boosting.evaluation.paired.rows).toBe(18);
    expect(report.variants.withoutPressure.pairedWithCombined.rows).toBe(18);
    expect(artifact.modelVersion).toBe('directional-linear-stack-v1');
    const holdout = [sample(90), sample(91)];
    const later = evaluateHoldout(holdout);
    expect(later.boosting.evaluation.paired.rows).toBe(2);
    expect(later.variants.withoutPressure.evaluation.paired.rows).toBe(2);
    expect(later.variants.combined.evaluation.paired.candidate.scored).toBe(2);
    const predictions = holdout.map((row) => predictHoldout(issueFeatures(row)));
    const mae = (predict) =>
      predictions.reduce(
        (sum, prediction, i) =>
          sum + Math.abs(predict(prediction).meanDisplacement - holdout[i].displacement),
        0,
      ) / holdout.length;
    expect(mae((prediction) => prediction.boosting)).toBe(
      later.boosting.evaluation.paired.candidate.displacementMaeUsd,
    );
    for (const name of ['withoutPressure', 'combined'])
      expect(mae((prediction) => prediction.variants[name])).toBe(
        later.variants[name].evaluation.paired.candidate.displacementMaeUsd,
      );
  });

  it('compares frozen individual fits with both baselines when the chart-led model cannot fit', () => {
    const pressureRows = rows.map((row) => ({
      ...row,
      featureValues: {
        ...row.featureValues,
        recentLegMove: null,
        regimeBias: null,
        reversalBias: null,
      },
    }));
    const { artifact, evaluateHoldout, predictHoldout } = train(pressureRows);
    expect(artifact).toBeNull();
    const holdout = [
      sample(75),
      { ...sample(76), momentumDisplacement: null },
      { ...sample(77), displacement: null },
    ];
    const scored = evaluateHoldout(holdout);
    expect(scored.variants.combined.evaluation).toBeNull();
    expect(scored.variants.chartOnly.evaluation).toBeNull();
    expect(scored.variants.pressureOnly.evaluation).toMatchObject({
      candidate: { scheduled: 3, issued: 3, scored: 2, probabilityRows: 2 },
      paired: {
        rows: 1,
        candidate: { scored: 1 },
        momentum: { scored: 1 },
        zeroChange: { scored: 1 },
      },
    });
    expect(scored.variants.indicatorsAndPressure.evaluation.paired.rows).toBe(1);
    expect(scored.boosting).toMatchObject({ reason: expect.any(String), evaluation: null });
    const features = issueFeatures(holdout[0]);
    const prediction = predictHoldout(features);
    expect(prediction).toMatchObject({
      variants: {
        combined: null,
        chartOnly: null,
        pressureOnly: { meanDisplacement: expect.any(Number) },
      },
      boosting: null,
    });
    expect(() => predictHoldout(holdout[0])).toThrow(/issue-time/);
    expect(() => predictHoldout({ ...features, horizonSeconds: 180 })).toThrow(/cohort/);
    expect(() => predictHoldout({ ...features, decisionAt: rows[0].decisionAt })).toThrow(
      /embargo/,
    );
    expect(
      predictHoldout({
        ...features,
        featureValues: { ...features.featureValues, spotFlowImbalance: null },
      }).variants.pressureOnly,
    ).toBeNull();
    const revised = evaluateHoldout([{ ...holdout[0], displacement: 500 }]);
    expect(revised.variants.pressureOnly.evaluation.paired.candidate.displacementMaeUsd).not.toBe(
      scored.variants.pressureOnly.evaluation.paired.candidate.displacementMaeUsd,
    );
    expect(evaluateHoldout(holdout)).toEqual(scored);
    expect(predictHoldout(features)).toEqual(prediction);
    expect(() => evaluateHoldout([{ ...holdout[0], provenance: 'original-recording' }])).toThrow(
      /mismatched/,
    );
    expect(() => evaluateHoldout([holdout[0], holdout[0]])).toThrow(/Duplicate/);
    const embargoEnd = rows.at(-1).decisionAt + 40 * 60000;
    expect(() => evaluateHoldout([{ ...holdout[0], decisionAt: embargoEnd }])).toThrow(/embargo/);
  });

  it('keeps partial feeds, unsupported cohorts, conflicting evidence and delayed labels out of issuance', () => {
    const row = rows.at(-1);
    const later = [
      row,
      {
        ...row,
        decisionAt: row.decisionAt + 3600000,
        featureValues: { ...row.featureValues, spotFlowImbalance: null },
      },
    ];
    const unsupported = forecastBitcoinDirection(
      { ...row, featureValues: later[1].featureValues },
      run.artifact,
    );
    expect(unsupported.status).toBe('unavailable');
    expect(unsupported.probabilities).toBeNull();
    expect(
      evaluateDirectionalHoldout({
        rows: [{ ...row, conflictReasons: ['conflicting_regime'] }],
        artifact: run.artifact,
      }).candidate.issued,
    ).toBe(0);
    expect(() => evaluateDirectionalHoldout({ rows: [rows[0]], artifact: run.artifact })).toThrow(
      /Holdout/,
    );
    expect(() => train([...rows, row])).toThrow(/Duplicate/);
    expect(() => train([{ ...row, provenance: 'original-recording' }])).toThrow(/mismatched/);
    expect(() => train([{ ...row, labelVersion: 'other-label' }])).toThrow(/mismatched/);
    const edited = JSON.parse(JSON.stringify(run.artifact));
    expect(verifyDirectionalArtifactDigest(edited)).toBe(true);
    edited.model.base.location[0] += 1;
    expect(verifyDirectionalArtifactDigest(edited)).toBe(false);
    expect(() => evaluateDirectionalHoldout({ rows: [row], artifact: edited })).toThrow(/digest/);
    const unsupportedCalibration = JSON.parse(JSON.stringify(run.artifact));
    unsupportedCalibration.support.calibrationByMask = {};
    expect(forecastBitcoinDirection(row, unsupportedCalibration).probabilities).toBeNull();
    const oneDay = Array.from({ length: 60 }, (_, i) => sample(i, 60000));
    const sparse = train(oneDay);
    expect(sparse.artifact).toBeNull();
    expect(sparse.report.heldOut.candidate.issued).toBe(0);
    expect(sparse.report.heldOut.baselinePair.rows).toBe(15);
    const late = rows.map((item, i) =>
      i === 8 ? { ...item, labelAvailableAt: rows.at(-1).decisionAt } : item,
    );
    expect(train(late).report.split.purged).toBeGreaterThan(run.report.split.purged);
  });

  it('withholds class probabilities on sparse calibration and preserves ablation and first-issue denominators', () => {
    const { calibrationStart, testStart } = run.report.split;
    const mutation = rows.map((row, i) => ({
      ...row,
      displacement:
        row.decisionAt >= calibrationStart && row.decisionAt < testStart ? 0 : row.displacement,
      conflictReasons: row.decisionAt >= testStart ? ['opposing_active_patterns'] : [],
      formations: [
        {
          id: 'formation',
          type: 'double-top',
          state: 'formed',
          geometryQuality: 0.85,
          intervalSeconds: 60,
          regime: 'bullish',
          confirmation: 'corroborated',
        },
      ],
      events: [
        {
          id: 'formation',
          type: 'formationCompletion',
          status: i === 0 ? 'censored' : 'observed',
          occurred: i === 0 ? null : true,
          timeToEventMs: i === 0 ? null : 1000,
        },
      ],
    }));
    const { artifact, report } = train(mutation);
    expect(artifact.calibrationStatus).toBe('unsupported');
    expect(forecastBitcoinDirection(rows.at(-1), artifact).probabilities).toBeNull();
    expect(report.heldOut.candidate.issued).toBe(0);
    expect(report.variants.pressureOnly.evaluation.candidate.issued).toBe(15);
    expect(report.formations).toMatchObject({
      uniqueFormations: 1,
      cohorts: [{ formations: 1, events: { formationCompletion: { yes: 0, no: 0, censored: 1 } } }],
    });
  });

  it('replays calibrated events independently of terminal prices and scores later opportunities without refitting', () => {
    const withEvent = (index) => {
      const row = sample(index);
      const opportunity = {
        type: 'continuation',
        id: 'trend-15',
        intervalSeconds: 15,
        side: 'bullish',
        level: row.anchor.price + 1,
        deadline: row.decisionAt + row.horizonSeconds * 1000,
      };
      const occurred = index % 3 !== 0;
      const timeToEventMs = occurred ? (index % 3 === 1 ? 18000 : 32000) : null;
      return {
        ...row,
        featureValues: { ...row.featureValues, regimeBias: 1 },
        displacement: null,
        eventOpportunities: [opportunity],
        events: [
          {
            ...opportunity,
            status: 'observed',
            occurred,
            eventAt: occurred ? row.decisionAt + timeToEventMs : null,
            timeToEventMs,
          },
        ],
      };
    };
    const panel = rows.map((_, i) => withEvent(i));
    const fit = train(panel);
    expect(fit.artifact).toBeNull();
    const artifact = JSON.parse(JSON.stringify(fit.eventArtifact));
    expect(verifyDirectionalEventArtifactDigest(artifact)).toBe(true);
    const { testStart } = fit.report.split;
    expect(artifact.availableAt).toBeLessThan(testStart);
    expect(fit.report.events.heldOut.byType.continuation).toMatchObject({
      opportunities: 15,
      issued: 15,
      scored: 15,
      positives: 10,
      timedHits: 10,
    });
    const revised = panel.map((row) => (row.decisionAt < testStart ? row : { ...row, events: [] }));
    const replay = train(revised, 'later-outcomes-revised');
    expect(replay.eventArtifact).toEqual(artifact);
    expect(replay.report.events.heldOut.byType.continuation).toMatchObject({
      opportunities: 15,
      issued: 15,
      scored: 0,
      unobserved: 15,
      timedHits: 0,
    });
    const later = Array.from({ length: 5 }, (_, i) => withEvent(i + 75));
    const [hit] = later[1].events;
    later[1].events = [
      { ...hit, status: 'censored', occurred: null, timeToEventMs: null, eventAt: null },
    ];
    later[4].conflictReasons = ['conflicting_regime'];
    const evidence = fit.evaluateHoldout(later).events;
    expect(evidence).toEqual(
      evaluateDirectionalEventHoldout({ rows: later, eventArtifact: artifact }),
    );
    expect(evidence.byType.continuation).toMatchObject({
      opportunities: 5,
      issued: 4,
      observed: 4,
      scored: 3,
      positives: 2,
      timedHits: 1,
      trainingBaseline: { scored: 3, timedHits: 1 },
    });
    const scored = [later[0], later[2], later[3]].map(({ events, ...row }) => {
      const forecast = forecastBitcoinDirection(issueFeatures(row), null, artifact);
      return { p: forecast.eventHeads.continuation.probability, yes: Number(events[0].occurred) };
    });
    expect(evidence.byType.continuation.brier).toBeCloseTo(
      scored.reduce((sum, call) => sum + (call.p - call.yes) ** 2, 0) / scored.length,
      12,
    );
    expect(evidence.byType.continuation.conditionalTimeMaeSeconds).toBeCloseTo(
      Math.abs(
        forecastBitcoinDirection(later[2], null, artifact).eventHeads.continuation
          .expectedTimeSeconds - 32,
      ),
      12,
    );
    expect(() =>
      evaluateDirectionalEventHoldout({ rows: [panel[0]], eventArtifact: artifact }),
    ).toThrow(/follow/);
    const { events: _labels, ...example } = later[0];
    const market = issueFeatures(example);
    const issued = forecastBitcoinDirection(market, null, artifact);
    expect(issued.eventHeads.continuation.status).toBe('issued');
    const contract = { target: 99999, officialOutcome: 'yes', contractTicker: 'ignored' };
    expect(
      JSON.stringify(
        forecastBitcoinDirection(
          {
            ...market,
            ...contract,
            anchor: { ...market.anchor, ...contract },
            featureValues: { ...market.featureValues, ...contract },
            eventOpportunities: market.eventOpportunities.map((opportunity) => ({
              ...opportunity,
              ...contract,
            })),
          },
          null,
          JSON.parse(JSON.stringify(artifact)),
        ),
      ),
    ).toBe(JSON.stringify(issued));
    const offGridAt = market.decisionAt + 1000;
    const offGrid = {
      ...market,
      decisionAt: offGridAt,
      anchor: {
        ...market.anchor,
        eventAt: offGridAt,
        receivedAt: offGridAt,
        availableAt: offGridAt,
      },
      eventOpportunities: market.eventOpportunities.map((opportunity) => ({
        ...opportunity,
        deadline: opportunity.deadline + 1000,
      })),
    };
    const otherSource = {
      ...market,
      provenance: 'original-recording',
      anchor: { ...market.anchor, provenance: 'original-recording' },
    };
    const unknownCalibration = {
      ...artifact,
      eventModel: { ...artifact.eventModel, calibrationVersion: 'unknown' },
    };
    for (const [features, model, reason] of [
      [offGrid, artifact, 'off_event_decision_grid'],
      [panel[0], artifact, 'artifact_not_available_at_decision'],
      [{ ...market, anchorReason: 'feed_gap' }, artifact, 'feed_gap'],
      [otherSource, artifact, 'artifact_cohort_mismatch'],
      [market, unknownCalibration, 'incompatible_artifact'],
    ]) {
      expect(forecastBitcoinDirection(features, null, model).eventHeads.continuation).toMatchObject(
        {
          reason,
          probability: null,
          expectedTimeSeconds: null,
        },
      );
    }
    artifact.datasetId = 'edited';
    expect(verifyDirectionalEventArtifactDigest(artifact)).toBe(false);
  });
});
