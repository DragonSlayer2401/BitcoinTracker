import { getKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  createOpeningTechnical,
  createOpeningDecision,
  getOpeningRound,
} from '../../../RoundForecast/utils/roundOpening.utils';
import {
  observe,
  indexFeeds,
  marketStart,
  marketAt,
} from '../../../RoundForecast/__tests__/helpers/openingFixtures';
import { getForecastAnnotations } from '../../utils/forecastAnnotations.utils';
import { getRoundAnnotations } from '../../utils/roundAnnotations.utils';
import { buildChartAnnotationSet } from '../../utils/chartAnnotationContract.utils';

const round = getOpeningRound(marketStart);
const { sample, structure } = observe(indexFeeds(marketStart, 50000, -0.02));
const issue = sample.issue;
const technical = createOpeningTechnical(round, sample, structure);
const pricePaths = technical.pricePaths;
const technicalIssuedAt = marketStart + 200;
const market = marketAt(marketStart + 3000, 50100);
const decision = createOpeningDecision(
  round,
  technical,
  market,
  market.receivedAt,
  marketStart + 4500,
);
const opening = { round, technical, technicalIssuedAt, decision };
const context = { series: issue.series, provenance: issue.provenance };
const readPrice = (overrides = {}) =>
  getForecastAnnotations({ ...context, asOf: marketStart, issue, pricePaths, ...overrides });
const rowsAt = (asOf, assessments = [], overrides = {}) => {
  const groups = {
    round: getRoundAnnotations({ ...context, opening, assessments, asOf, ...overrides }),
  };
  return buildChartAnnotationSet({ ...context, scope: 'round', asOf, groups }).annotations;
};
const ofKind = (rows, kind) => rows.filter((row) => row.kind === kind);

it('reproduces each issued scenario knot and both types of range from the actual paths', () => {
  expect(pricePaths.status).toBe('available');
  const rows = readPrice();
  for (const path of pricePaths.paths) {
    const trajectory = rows.find((row) => row.kind === 'forecast-path' && row.entityId === path.id);
    expect(trajectory).toMatchObject({
      detectedAt: issue.decisionAt,
      availableAt: issue.decisionAt,
      basis: 'projected',
      relevance: path.id === pricePaths.primaryPathId ? 'primary' : 'alternative',
      geometry: {
        points: path.points.map((point) => ({
          time: issue.decisionAt + point.elapsedMs,
          price: point.price,
        })),
      },
    });
    const objective = rows.find(
      (row) => row.kind === 'price-objective' && row.entityId === path.id,
    );
    if (path.objectiveElapsedMs === null) expect(objective.geometry.type).toBe('line');
    else
      expect(objective.geometry.points).toEqual([
        { time: marketStart + path.objectiveElapsedMs, price: path.objective },
      ]);
    if (path.invalidation != null)
      expect(
        rows.find((row) => row.kind === 'invalidation-boundary' && row.entityId === path.id)
          .geometry.points,
      ).toEqual([
        { time: marketStart, price: path.invalidation },
        { time: marketStart + pricePaths.durationMs, price: path.invalidation },
      ]);
  }
  for (const field of ['range', 'terminalRange']) {
    const envelope = rows.find((row) => row.kind === 'forecast-interval' && row.part === field);
    expect(envelope.geometry.points).toEqual(
      pricePaths.horizons
        .filter((h) => h[field])
        .map((h) => ({
          time: marketStart + h.elapsedMs,
          lower: h[field].lower,
          upper: h[field].upper,
        })),
    );
    expect(envelope.evidence.nominalCoverage).toBeNull();
  }
  const h = issue.forecasts.find((horizon) => horizon.expectedPrice != null);
  expect(ofKind(rows, 'forecast-endpoint')).toContainEqual(
    expect.objectContaining({
      geometry: {
        type: 'point',
        points: [{ time: marketStart + h.horizonSeconds * 1000, price: h.expectedPrice }],
      },
    }),
  );
});

it('excludes forecasts before receipt and mismatched sources, issue anchors and recording identities', () => {
  expect(readPrice({ asOf: marketStart - 1 })).toEqual([]);
  expect(readPrice({ provenance: 'synthetic-fixture' })).toEqual([]);
  expect(readPrice({ series: { ...issue.series, construction: 'other' } })).toEqual([]);
  const taped = { ...issue.series, recordingId: 'another-tape' };
  expect(
    ofKind(readPrice({ series: taped, issue: { ...issue, series: taped } }), 'forecast-path'),
  ).toEqual([]);
  expect(
    ofKind(
      readPrice({
        pricePaths: {
          ...pricePaths,
          anchor: { ...pricePaths.anchor, availableAt: marketStart - 1 },
        },
      }),
      'forecast-path',
    ),
  ).toEqual([]);
  const abstention = readPrice({
    issue: { ...issue, forecasts: [] },
    pricePaths: { ...pricePaths, status: 'unavailable' },
  });
  expect(abstention).toEqual([]);
});

it('makes frozen paths available when the original is saved and pins a delayed side to its exact issuance', () => {
  expect(rowsAt(technicalIssuedAt - 1)).toEqual([]);
  const first = rowsAt(technicalIssuedAt);
  expect(ofKind(first, 'forecast-path')).toHaveLength(pricePaths.paths.length);
  expect(first.every((entry) => entry.availableAt === technicalIssuedAt)).toBe(true);
  expect(ofKind(first, 'round-opening')).toEqual([]);
  const later = rowsAt(decision.issuedAt);
  expect(ofKind(later, 'forecast-path')).toEqual(ofKind(first, 'forecast-path'));
  expect(ofKind(later, 'round-opening')[0]).toMatchObject({
    state: 'issued',
    geometry: { type: 'time-marker', points: [{ time: decision.issuedAt }] },
    evidence: { side: 'DOWN', openingAnchor: technical.anchor },
    availableAt: decision.issuedAt,
  });
  expect(ofKind(later, 'contract-target')[0].geometry.points).toEqual([
    { time: decision.issuedAt, price: market.target },
  ]);
});

const assessmentAt = (observedAt, status = 'viable', previousStatus = null) => {
  const id = round.key + '/assessment/' + observedAt;
  return {
    schemaVersion: 'round-monitoring-v1',
    id,
    round,
    openingIssuedAt: technicalIssuedAt,
    openingDecisionAt: decision.issuedAt,
    observedAt,
    issuedAt: observedAt + 5,
    outcome: null,
    positions: [],
    thesis: {
      schemaVersion: 'round-thesis-v1',
      roundKey: round.key,
      technicalDecisionAt: marketStart,
      openingDecisionAt: decision.issuedAt,
      sourceId: issue.series.sourceId,
      observedAt,
      status,
      previousStatus,
      side: decision.side,
      reason: 'original_invalidation_or_boundary_breached',
      evidence: { price: 49901, anchorAt: observedAt - 1000 },
      recovery: { status: 'adverse' },
      strongFailure: status === 'invalidated',
    },
  };
};
const simulated = (row, overrides = {}) => ({
  schemaVersion: 'round-position-v1',
  basis: 'simulated',
  account: 'advisor',
  positionId: 'example-position',
  holdingStatus: 'held',
  recommendationId: row.id + '/recommendation/0',
  observedAt: row.observedAt,
  side: decision.side,
  action: 'HOLD DOWN',
  evidenceStatus: 'available',
  fillId: 'entry',
  fillAt: decision.issuedAt + 500,
  entryQuantity: 2,
  ...overrides,
});

it('preserves the opening through risk, a hypothetical recommendation, a recorded sale fill and settlement across pages', () => {
  // The round store can contain a mix of ledger-backed rows and a later hypothetical recommendation.
  const a = assessmentAt(marketStart + 8000);
  a.positions = [simulated(a)];
  const b = assessmentAt(round.expiresAt - 800, 'invalidated', 'viable');
  b.thesis.recovery.status = 'locked-loss';
  b.positions = [
    simulated(b, {
      basis: 'hypothetical',
      account: null,
      positionId: null,
      fillId: null,
      fillAt: null,
      action: 'SELL DOWN',
      quantity: 1,
      reason: 'net_exit_exceeds_locked_payout_and_reserve',
      economics: {
        netExitProceeds: 0.5,
        holdValue: 0,
        requiredAdvantage: 0.06,
        validUntil: b.issuedAt + 500,
      },
    }),
  ];
  const c = assessmentAt(round.expiresAt - 150, 'invalidated', 'invalidated');
  const exitAt = b.issuedAt + 240;
  c.positions = [simulated(c, { action: 'EXITED', exitFillId: 'exit', exitFillAt: exitAt })];
  const d = assessmentAt(round.expiresAt + 1000, 'unavailable', null);
  const official = getKalshiOutcome(
    {
      ...market,
      status: 'finalized',
      result: 'yes',
      settledAt: round.expiresAt + 200,
      receivedAt: round.expiresAt + 400,
      settlementPrice: 51023.45,
    },
    d.observedAt,
  );
  d.outcome = official;
  d.positions = [simulated(d, { action: 'EXITED', exitFillId: 'exit', exitFillAt: exitAt })];
  const completed = rowsAt(d.issuedAt, [a, b, c, d]);
  expect(ofKind(completed, 'round-opening')).toEqual(
    ofKind(rowsAt(decision.issuedAt), 'round-opening'),
  );
  expect(ofKind(completed, 'thesis-transition')).toHaveLength(2);
  const sale = ofKind(completed, 'exit-recommendation');
  expect(sale).toHaveLength(1);
  expect(sale[0]).toMatchObject({
    availableAt: b.issuedAt,
    geometry: { type: 'time-marker', points: [{ time: b.issuedAt }] },
    evidence: { basis: 'hypothetical', quoteValidUntil: b.issuedAt + 500 },
  });
  expect(ofKind(completed, 'exit-fill')).toHaveLength(1);
  expect(ofKind(completed, 'exit-fill')[0].geometry.points).toEqual([{ time: exitAt }]);
  expect(ofKind(completed, 'entry-fill')).toHaveLength(1);
  expect(ofKind(completed, 'official-settlement')[0]).toMatchObject({
    availableAt: official.confirmedThrough,
    evidence: { settlementAverage: 51023.45 },
    geometry: { type: 'time-marker', points: [{ time: official.settledAt }] },
  });
  const page2 = rowsAt(d.issuedAt, [c, d], { previousAssessment: b });
  const combined = new Map(
    [...rowsAt(d.issuedAt, [a, b]), ...page2].map((item) => [item.id, item]),
  );
  expect([...combined.values()].sort((l, r) => l.id.localeCompare(r.id))).toEqual(
    [...completed].sort((l, r) => l.id.localeCompare(r.id)),
  );
  expect(ofKind(rowsAt(b.issuedAt - 1, [a, b, c, d]), 'exit-recommendation')).toEqual([]);
  expect(
    ofKind(
      rowsAt(d.issuedAt, [{ ...d, openingIssuedAt: technicalIssuedAt + 1 }]),
      'official-settlement',
    ),
  ).toEqual([]);
  expect(
    ofKind(
      rowsAt(d.issuedAt, [{ ...d, outcome: { ...official, marketTicker: 'another-market' } }]),
      'official-settlement',
    ),
  ).toEqual([]);
});
