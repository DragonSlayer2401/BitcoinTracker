/** @jest-environment node */

import { contextRow, observations, publication } from './helpers/contextRow';
import {
  contextModelVersion,
  predictContextModels,
  trainContextModels,
} from '../../utils/contextModels.utils';
import { openingFeatureVersion } from '@/features/Forecasting/features/ProbabilisticForecast/utils/inference.utils';
import { trainCandidate } from '../../../ProbabilisticLearning/utils/training.utils';

describe('Fit independent contextual models with one official label per checkpoint and round', () => {
  it('keeps early, duplicate, stale and post-cutoff examples out of development', () => {
    const rows = observations(480);
    rows[0].settledAt = publication + 1;
    rows[1].settledAt = rows[1].decisionAt;
    rows[2].direction = null;
    rows[3].valid = false;
    rows[4].features = { trendAge: NaN };
    rows[5].featureSchemaVersion = openingFeatureVersion;
    rows[6].issuedAt = rows[6].decisionAt - 1;
    rows[7].issuedAt = rows[7].startsAt - 30_000;
    rows[8].provenance = 'reconstructed';
    rows.push({ ...rows[9], direction: 'DOWN' });
    const second = contextRow(10, 'T+5', 5);
    rows.push(second, { ...contextRow(11, 'T+5', 5), provenance: 'reconstructed' });
    expect(trainContextModels(rows, publication)).toMatchObject({
      status: 'insufficient_data',
      artifact: null,
      report: {
        checkpoints: {
          'T-60': {
            eligible: 471,
            reconstructed: 1,
            required: 480,
            exclusions: {
              duplicate: 1,
              unavailable_features: 3,
              unresolved_or_late: 3,
              missing_or_invalid_clocks: 2,
            },
          },
          'T+5': { eligible: 1, exclusions: { provenance: 1 } },
        },
      },
    });
    expect(
      trainContextModels(
        observations(480).map((row) => ({ ...row, direction: 'UP' })),
        publication,
      ).artifact,
    ).toBeNull();
  });

  it('preserves a V3 fit while freezing each ablation and the independent raw control', () => {
    const rows = observations(480);
    const native = rows.map((row) => ({ ...row, outcome: row.direction }));
    const old = trainCandidate(native, publication);
    const frozen = JSON.stringify({ native, old });
    const { artifact, report } = trainContextModels(rows, publication);
    expect(JSON.stringify({ native, old })).toBe(frozen);
    expect(old.artifact.featureSchemaVersion).toBe(openingFeatureVersion);
    expect(artifact.modelVersion).toBe(contextModelVersion);
    const { models } = artifact.checkpoints['T-60'];
    const keys = (name) => models[name].columns.map(({ key }) => key);
    expect(keys('C')).toContain('legProgress');
    expect(keys('C')).not.toContain('boundaryResponse');
    expect(keys('D')).toContain('structuralRisk');
    expect(keys('E')).toContain('higherPersistence');
    expect(keys('F')).toContain('objectiveBalance');
    expect(keys('H')).toEqual(['rawReturn', 'rawDrift', 'rawVolatility', 'rawVolumeChange']);
    expect(keys('G')).toEqual(
      expect.arrayContaining([
        'legProgress',
        'structuralRisk',
        'higherPersistence',
        'objectiveBalance',
      ]),
    );
    for (const key of ['futureDirection', 'rawReturn', 'spotResponse', 'analogUp'])
      expect(keys('G')).not.toContain(key);
    expect(keys('pressure')).toContain('spotResponse');
    expect(keys('analog')).toContain('analogUp');
    expect(keys('boosted')).toEqual(keys('G'));
    expect(models.boosted.algorithm).toBe('boosted');
    const { scores } = report.checkpoints['T-60'].folds[0];
    expect(scores.C.test.brier).toBeLessThan(scores.base.test.brier);
    expect(scores.C.selection.plattBrier).toBeLessThan(scores.C.selection.rawBrier);

    const next = contextRow(901);
    const replay = predictContextModels(JSON.parse(JSON.stringify(artifact)), next);
    expect(Object.keys(replay)).toEqual(Object.keys(models));
    expect(replay.C.probabilityUp + replay.C.probabilityDown).toBe(1);
    expect(replay.G.contributions[0]).toMatchObject({ feature: 'legProgress' });
    expect(
      predictContextModels(artifact, {
        ...next,
        features: { ...next.features, analogUp: null, analogContinuation: null },
      }).analog,
    ).toBeUndefined();
    expect(
      predictContextModels(artifact, { ...next, features: { ...next.features, legProgress: -1 } }).C
        .probabilityUp,
    ).toBeLessThan(replay.C.probabilityUp);
    expect(
      predictContextModels(artifact, { ...next, features: { rawDrift: 0, rawReturn: 1 } }),
    ).toEqual({ H: expect.any(Object) });
    expect(predictContextModels(artifact, contextRow(901, 'T', 0))).toEqual({});
    expect(predictContextModels(artifact, { ...next, featureSchemaVersion: 'wrong' })).toEqual({});
    expect(predictContextModels({ ...artifact, publishedAt: next.decisionAt + 1 }, next)).toEqual(
      {},
    );
    expect(predictContextModels(artifact, { ...next, issuedAt: next.startsAt })).toEqual({});
    expect(predictContextModels(artifact, { ...next, issuedAt: undefined })).toEqual(replay);
  });

  it('purges delayed labels and overlapping outcomes before calibration, selection and test', () => {
    const rows = observations(480);
    rows[10].settledAt = rows[195].decisionAt;
    rows[200].settledAt = rows[300].decisionAt;
    rows[355].settledAt = rows[410].decisionAt;
    const { artifact, report } = trainContextModels(rows, publication);
    const { training, calibration, selection, test } = report.checkpoints['T-60'].folds[0].periods;
    expect(training.availableAt).toBeLessThan(calibration.first);
    expect(calibration.availableAt).toBeLessThan(selection.first);
    expect(selection.availableAt).toBeLessThan(test.first);
    expect(test.count).toBe(96);
    for (const row of rows.slice(-96)) {
      row.direction = row.direction === 'UP' ? 'DOWN' : 'UP';
      row.features.rawReturn = 1e4;
    }
    const changed = trainContextModels([...rows].reverse(), publication);
    expect(changed.artifact).toEqual(artifact);
    expect(changed.report.checkpoints['T-60'].folds[0].scores.C.test.accuracy).toBeLessThan(
      report.checkpoints['T-60'].folds[0].scores.C.test.accuracy,
    );
  });

  it('learns different relationships at the open, then advances with fresh blocks without rewriting earlier forecasts', () => {
    const first = observations(480);
    const original = trainContextModels(first, publication).artifact;
    const before = predictContextModels(original, contextRow(901));
    const opening = first.map((row, i) => ({
      ...contextRow(i, 'T', 0),
      features: { ...row.features, legProgress: -row.features.legProgress },
    }));
    const { artifact, report } = trainContextModels(
      [...observations(679), ...opening],
      publication,
    );
    expect(artifact.checkpoints['T-60'].trainingEnd).toBeGreaterThan(
      original.checkpoints['T-60'].trainingEnd,
    );
    expect(report.checkpoints['T-60'].unusedTail).toBe(7);
    const folds = report.checkpoints['T-60'].folds;
    expect(folds).toHaveLength(3);
    expect(folds[1].periods.test.last).toBeLessThan(folds[2].periods.test.first);
    expect(predictContextModels(artifact, contextRow(901, 'T', 0)).C.probabilityUp).toBeLessThan(
      predictContextModels(artifact, contextRow(901)).C.probabilityUp,
    );
    expect(predictContextModels(original, contextRow(901))).toEqual(before);
  });
});
