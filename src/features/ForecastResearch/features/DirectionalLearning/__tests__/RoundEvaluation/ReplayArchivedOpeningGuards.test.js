import { replayOpeningGuards } from '../../utils/openingGuardEvaluation.utils';

const anchor = { price: 100, eventAt: 60_000, availableAt: 61_000 };
const technical = (rule, scenario, mode = 'heuristic') => ({
  anchor,
  chart: {
    roundHorizon: {
      mode,
      status: 'issued',
      horizonSeconds: 900,
      expectedPrice: anchor.price,
      uncertainty: { horizonLogScale: 0.01 },
    },
  },
  pricePaths: {
    primaryPathId: 'path',
    paths: [
      {
        id: 'path',
        kind: scenario,
        points: [
          { elapsedMs: 0, price: anchor.price },
          { elapsedMs: 60_000, price: 99 },
          { elapsedMs: 900_000, price: rule === 'chart_trend' ? 99 : 90 },
        ],
      },
    ],
    evidence: { recentMove: -4, scale: 1 },
  },
  trend: {
    method: rule,
    side: 'DOWN',
    projectedEndpoint: rule === 'chart_trend' ? anchor.price : 90,
    projectedOpen: rule === 'chart_trend' ? 101.71 : 99,
  },
});

it('retains a primary midpoint call only for the flat-only replay when closes were not archived', () => {
  expect(replayOpeningGuards(technical('primary_path_trend', 'range_reversion'))).toMatchObject({
    midpointOnly: null,
    flatOnly: 'DOWN',
    combined: null,
    midpointWasSelected: true,
    exactFlatChartSelected: false,
    missingEvidence: ['completed_minute_closes_not_archived'],
  });
});

it('diagnoses the exact-flat chart and keeps its unrecorded fallback unresolved', () => {
  const replay = replayOpeningGuards(technical('chart_trend', 'range_reversion'));
  expect(replay).toMatchObject({
    midpointOnly: 'DOWN',
    flatOnly: null,
    combined: null,
    midpointWasSelected: false,
    exactFlatChartSelected: true,
    chartEvidence: { reason: 'flat_endpoint' },
    missingEvidence: ['unused_observed_fallback_not_archived'],
  });
  expect(replay.openingGap).toBeCloseTo(1.71);
});

it('checks a trained chart before a recorded non-midpoint path and retains a recorded observation fallback', () => {
  const path = technical('primary_path_trend', 'trend_down', 'trained');
  expect(replayOpeningGuards(path)).toMatchObject({
    midpointOnly: 'DOWN',
    flatOnly: null,
    combined: null,
    chartEvidence: { reason: 'flat_endpoint' },
  });
  path.trend = { method: 'observed_price_trend', side: 'UP' };
  expect(replayOpeningGuards(path)).toMatchObject({
    midpointOnly: 'UP',
    flatOnly: 'UP',
    combined: 'UP',
    missingEvidence: [],
  });
});
