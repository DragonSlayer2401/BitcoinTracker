/** @jest-environment node */

import { contextRow, publication } from './helpers/contextRow';
import {
  predictContextModels,
  trainContextModels,
  compareContextModels,
} from '../../utils/contextModels.utils';

const setup = (i) => {
  const row = contextRow(i);
  const side = i % 4 < 2 ? -1 : 1;
  const failure = i % 2 === 0;
  return {
    ...row,
    features: { ...row.features, structuralRisk: side * (failure ? -1 : 1) },
    trendDirection: side,
    breakDirection: side,
    protectedLevel: 100,
    boundaries: { support: 90, resistance: 110 },
    pathAvailableAt: row.settledAt + 10_000,
    events: {
      structuralBreak: failure,
      changeOfCharacter: failure,
      failedContinuation: failure,
      breakoutSuccess: !failure,
      breakoutFailure: failure,
      reversal: failure,
      continuation: !failure,
      trendToConsolidation: false,
    },
    probabilities: { structuralBreak: 0.6, trendToConsolidation: 0.2, reversal: 0.5 },
  };
};

describe('Evaluate binary structural and transition outcomes separately from settlement', () => {
  it('aligns opposite trends and measures incremental loss against a matched event baseline', () => {
    const rows = Array.from({ length: 480 }, (_, i) => setup(i));
    rows[3].pathAvailableAt = rows[220].decisionAt;
    const { artifact, report } = trainContextModels(rows, publication);
    const event = report.checkpoints['T-60'].events.structuralBreak;
    expect(event).toMatchObject({ eligible: 480, ready: true });
    expect(event.folds[0].purged).toBeGreaterThan(report.checkpoints['T-60'].folds[0].purged);
    expect(event.folds[0].scores.brierReduction).toBeGreaterThan(0);
    const future = [setup(900), setup(901), setup(902), setup(903)];
    for (const row of future) row.predictions = predictContextModels(artifact, row);
    const scores = future.map((row) => row.predictions.events.structuralBreak.probability);
    expect(scores[0]).toBeGreaterThan(scores[1]);
    expect(scores[2]).toBeGreaterThan(scores[3]);
    const changed = { ...future[0], events: {}, direction: 'UP', pathAvailableAt: null };
    expect(predictContextModels(artifact, changed)).toEqual(future[0].predictions);
    expect(
      predictContextModels(artifact, { ...changed, protectedLevel: null }).events.structuralBreak,
    ).toBeUndefined();
    expect(
      predictContextModels(artifact, { ...changed, breakDirection: 0 }).events.breakoutSuccess,
    ).toBeUndefined();
    const asOf = future[3].settledAt;
    const { events } = compareContextModels(future, asOf).checkpoints['T-60'];
    expect(events.structuralBreak).toMatchObject({
      eligible: 3,
      analog: { scored: 3 },
      ridge: { scored: 3 },
    });
    expect(events.structuralBreak.brierReduction).toBeGreaterThan(0);
    expect(events.reversal.eligible).toBe(4);
    expect(events.trendToConsolidation.analog.brier).toBeCloseTo(0.04);
  });

  it('does not train a path classifier until all required paths are observed', () => {
    const rows = Array.from({ length: 480 }, (_, i) => setup(i));
    rows[0].pathAvailableAt = publication + 1;
    rows[1].pathAvailableAt = null;
    const { artifact, report } = trainContextModels(rows, publication);
    const { events } = report.checkpoints['T-60'];
    expect(events.reversal.ready).toBe(true);
    expect(events.structuralBreak).toMatchObject({ eligible: 478, ready: false });
    const forecasts = predictContextModels(artifact, setup(900));
    expect(forecasts.events.structuralBreak).toBeUndefined();
    const { events: ignored, ...settlement } = forecasts;
    const stripped = trainContextModels(
      rows.map((row) => ({ ...row, events: {} })),
      publication,
    );
    expect(predictContextModels(stripped.artifact, setup(900))).toEqual(settlement);
  });
});
