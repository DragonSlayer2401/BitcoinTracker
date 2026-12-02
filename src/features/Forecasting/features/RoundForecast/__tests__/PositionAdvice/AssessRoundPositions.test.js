/** @jest-environment node */
import { assessRoundPositions } from '../../utils/roundPosition.utils';
import {
  createOpeningDecision,
  createOpeningTechnical,
  getOpeningRound,
} from '../../utils/roundOpening.utils';
import { indexFeeds, marketStart, observe } from '../helpers/openingFixtures';
import {
  createMarketMetadata,
  createRoundingRuleEvidence,
  createSpecifiedMarket,
  createTradingInputs,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import { readRoundExitBook } from '@/services/research/roundMonitoring/roundPositionEvidence.service';
import { createClient } from '@libsql/client/node';
import { createResearchRepository } from '@/services/research/research.repository';
import {
  createRoundMonitor,
  readRoundExitPolicy,
} from '@/services/research/roundMonitoring/roundMonitor.service';
import { createPaperTradingRepository } from '@/services/research/paperTrading/paperTrading.repository';
import { createPaperTradingService } from '@/services/research/paperTrading/paperTrading.service';
import { createTradingForecast } from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '../../../TechnicalForecast/utils/technicalStructure.utils';

jest.mock('server-only', () => ({}));
jest.mock('@libsql/client', () => jest.requireActual('@libsql/client/node'));
const round = getOpeningRound(marketStart);
const observedAt = round.expiresAt - 800;
const metadata = createMarketMetadata({ floor_strike: 51_000 });
const roundingRuleEvidence = createRoundingRuleEvidence(metadata, marketStart, {
  source: {
    id: 'kalshi',
    kind: 'official',
    url: 'https://kalshi.com/test-fixture/rounding',
    documentVersion: 'mock-exchange-only',
    retrievedAt: marketStart,
  },
});
const market = createSpecifiedMarket({ now: marketStart, raw: metadata, roundingRuleEvidence });
const refreshedMarket = (at) =>
  createSpecifiedMarket({ now: at, raw: metadata, roundingRuleEvidence });
const { sample, structure } = observe(indexFeeds(marketStart));
const technical = createOpeningTechnical(round, sample, structure);
const decision = createOpeningDecision(round, technical, market, marketStart, marketStart);
const opening = { round, technical, decision, technicalIssuedAt: marketStart };
const thesis = {
  schemaVersion: 'round-thesis-v1',
  roundKey: round.key,
  side: decision.side,
  sourceId: 'cf-brti',
  technicalDecisionAt: technical.decisionAt,
  openingDecisionAt: decision.issuedAt,
  observedAt,
  status: 'invalidated',
  strongFailure: true,
  recovery: { status: 'locked-loss' },
};
const { book: raw } = createTradingInputs(market);
const book = {
  ...raw,
  requestedAt: observedAt - 4,
  receivedAt: observedAt - 2,
  availableAt: observedAt,
  fee: { ...raw.fee, checkedAt: observedAt - 1, validUntil: observedAt + 5000 },
  yesAsks: [
    { price: 0.4, quantity: 2 },
    { price: 0.45, quantity: 2 },
  ],
};
const pathSettlement = {
  schemaVersion: 'price-path-settlement-v1',
  decisionAt: observedAt,
  remainingMs: 800,
  contractTicker: market.ticker,
  target: market.target,
  outcomeDefinition: market.outcomeDefinition,
  localComparison: 'positive-remaining-price-bound',
  localResult: 'YES',
  missingElapsedTimes: [],
  futureTimes: [round.expiresAt],
  observedSlots: Array.from({ length: 59 }, (_, i) => {
    const t = round.expiresAt - (59 - i) * 1000;
    return {
      observedAt: t,
      receivedAt: t + 40,
      availableAt: t + 100,
      revisionId: 'observed-' + i,
      value: '52000',
    };
  }),
};
const position = {
  account: 'advisor',
  positionId: 'p',
  policyId: 'ledger',
  holdingStatus: 'held',
  side: 'DOWN',
  quantity: 3,
  availableQuantity: 3,
  intentAt: marketStart,
  fillAt: marketStart + 2000,
  fillId: 'entry:execution',
};
const evidence = (positions) => ({
  schemaVersion: 'round-position-evidence-v1',
  contract: market,
  observedAt,
  status: 'available',
  positions,
});
const assess = (options = {}) =>
  assessRoundPositions({
    opening,
    thesis,
    observedAt,
    market: refreshedMarket(observedAt),
    pathSettlement,
    book,
    positionEvidence: evidence([position]),
    ...options,
  })[0];

it('saves a paper-held DOWN sale recommendation through the monitor after a BRTI resistance failure and a locked payout', async () => {
  const client = createClient({ url: ':memory:' });
  let at = marketStart;
  const now = () => at;
  const repository = createResearchRepository({ client, now });
  const depth = () => ({
    ...raw,
    receivedAt: at,
    fee: { ...raw.fee, checkedAt: at, validUntil: at + 30_000 },
  });
  const paper = createPaperTradingService({
    repository: createPaperTradingRepository({ client, now }),
    now,
    loadBook: depth,
    loadMarket: () => null,
  });
  const monitor = createRoundMonitor({
    repository,
    now,
    loadBook: (contract) => readRoundExitBook(contract, { loadBook: depth, now }),
  });
  const chart = createLiveChartSession();
  const tracker = createTechnicalStructureTracker();
  const chartAt = () => {
    // Original history trends down. The subsequent rally breaks that resistance
    // over many observed closes and ultimately fixes the local closing price floor.
    const feeds = indexFeeds(at);
    const value = (time) =>
      50000 + ((time - marketStart) / 1000) * (time <= marketStart ? -0.02 : 4);
    for (const row of feeds.chartReferenceBatch.rows) row.value = value(row.time).toFixed(2);
    for (const row of feeds.presentationBenchmark.samples)
      row.price = Number(value(row.time).toFixed(2));
    const sample = chart({ now: at, marketData: feeds });
    const observedPrices = chart.getObservedPrices();
    return {
      sample,
      observedPrices,
      structure: tracker.observe(observedPrices),
      marketAvailableAt: at,
    };
  };
  try {
    const initial = chartAt();
    const start = await repository.observeOpeningRound({
      round,
      technical: createOpeningTechnical(round, initial.sample, initial.structure),
      market,
      marketAvailableAt: at,
      observedAt: at,
    });
    expect(start.technical.thesis.outlook).toBe('bearish');
    expect(start.decision.side).toBe('DOWN');
    at += 540_000;
    const input = {
      market,
      getForecast: ({ contract, now }) => createTradingForecast(contract, now, 0.03),
    };
    await paper.advance(input);
    at += 3000;
    await paper.advance(input);
    at = round.expiresAt - 4000;
    const liveMarket = refreshedMarket(at);
    const pre = await monitor.observe({ ...chartAt(), market: liveMarket });
    expect(pre.positions[0]).toMatchObject({
      basis: 'simulated',
      account: 'paper',
      holdingStatus: 'held',
      side: 'DOWN',
    });
    await monitor.refreshExitBook(pre, liveMarket);
    at = round.expiresAt - 1000;
    const live = await monitor.observe({ ...chartAt(), market: liveMarket });
    expect(live.thesis).toMatchObject({
      status: 'invalidated',
      strongFailure: true,
      recovery: { status: 'locked-loss' },
    });
    expect(live.positions[0]).toMatchObject({
      action: 'SELL DOWN',
      basis: 'simulated',
      holdingStatus: 'held',
      fillId: pre.positions[0].fillId,
      economics: { netExitProceeds: expect.any(Number), holdValue: 0 },
    });
    expect(await repository.readRoundAssessment(round, at)).toEqual(live);
    at += 100;
    const stale = await monitor.observe({ ...chartAt(), market: null });
    expect(stale.positions[0]).toMatchObject({
      basis: 'simulated',
      fillId: pre.positions[0].fillId,
      action: 'HOLD — ELEVATED RISK',
      economics: { netExitProceeds: null },
    });
  } finally {
    client.close();
  }
});

it('prices the full held side at executable bid depth after slippage, fees and a per-contract margin', () => {
  expect(decision.side).toBe('DOWN');
  const result = assess();
  expect(result).toMatchObject({
    action: 'SELL DOWN',
    basis: 'simulated',
    holdingStatus: 'held',
    quantity: 3,
    economics: {
      version: 'round-position-economics-v1',
      holdValue: 0,
      holdBasis: 'positive-remaining-price-bound',
      quantity: 3,
      fees: 0.0513,
      grossExitProceeds: 1.72,
      netExitProceeds: 1.6687,
      uncertaintyReserve: 0.15,
      requiredAdvantage: 0.18,
      validUntil: round.expiresAt,
    },
  });
  expect(result.economics.fees).toBeGreaterThan(0);
  expect(result.economics.netExitProceeds).toBeCloseTo(1.72 - result.economics.fees, 6);
  expect(assess({ policy: { uncertaintyReservePerContract: 0.6 } }).reason).toBe(
    'net_exit_advantage_insufficient',
  );
  expect(assess({ positionEvidence: evidence([]) })).toMatchObject({
    action: 'SELL DOWN',
    basis: 'hypothetical',
    quantity: 1,
    fillId: null,
  });
});

it('honors configured reserves and withholds a sale for malformed settings', () => {
  expect(readRoundExitPolicy({})).toEqual({});
  expect(
    assess({ policy: readRoundExitPolicy({ ROUND_EXIT_UNCERTAINTY_PER_CONTRACT: '0.70' }) }),
  ).toMatchObject({
    action: 'HOLD — ELEVATED RISK',
    reason: 'net_exit_advantage_insufficient',
  });
  expect(
    assess({ policy: readRoundExitPolicy({ ROUND_EXIT_SLIPPAGE_PER_CONTRACT: 'invalid' }) }),
  ).toMatchObject({
    action: 'HOLD — ELEVATED RISK',
    economics: { reason: 'invalid_exit_policy', slippagePerContract: null },
  });
});

it.each([
  [
    'unsigned path loss',
    {
      pathSettlement: { ...pathSettlement, localComparison: null },
      projection: { probabilityYes: 0.999 },
      thesis: { ...thesis, recovery: { status: 'adverse' } },
    },
  ],
  [
    'adverse paths without a reproduced mathematical bound',
    {
      pathSettlement: {
        ...pathSettlement,
        observedSlots: pathSettlement.observedSlots.map((s) => ({ ...s, value: '50000' })),
      },
    },
  ],
  [
    'duplicate second',
    {
      pathSettlement: {
        ...pathSettlement,
        observedSlots: pathSettlement.observedSlots.map((s, i, a) => (i === 1 ? a[0] : s)),
      },
    },
  ],
  ['structural uncertainty', { thesis: { ...thesis, strongFailure: false } }],
  ['expired market status', { market }],
  ['book fetched later', { book: { ...book, availableAt: observedAt + 1 } }],
  ['fee data unavailable', { book: { ...book, fee: { available: false, checkedAt: observedAt } } }],
  ['uncovered quantity', { book: { ...book, yesAsks: [{ price: 0.4, quantity: 2 }] } }],
  ['expired before issuance', { issuedAt: round.expiresAt }],
  ['wrong contract', { book: { ...book, ticker: book.ticker + '-OTHER' } }],
  [
    'unavailable quantity rules',
    {
      market: createSpecifiedMarket({
        raw: createMarketMetadata({ floor_strike: 51_000 }),
        now: marketStart,
        quantityRuleEvidence: null,
      }),
    },
  ],
  ['reserved contracts', { positionEvidence: evidence([{ ...position, availableQuantity: 1 }]) }],
  [
    'original side differs from the actual fill',
    { positionEvidence: evidence([{ ...position, side: 'UP' }]) },
  ],
])('retains an elevated-risk holding with %s', (_label, options) => {
  expect(assess(options).action).toBe('HOLD — ELEVATED RISK');
});

it('keeps ordinary fluctuations on HOLD and separates an actual exit from official settlement', () => {
  expect(
    assess({ thesis: { ...thesis, status: 'viable', strongFailure: false }, pathSettlement: null }),
  ).toMatchObject({ action: 'HOLD DOWN', basis: 'simulated' });
  const up = { ...decision, side: 'UP' };
  expect(
    assess({
      opening: { ...opening, decision: up },
      thesis: { ...thesis, side: 'UP', status: 'viable', strongFailure: false },
      positionEvidence: evidence([{ ...position, side: 'UP' }]),
    }),
  ).toMatchObject({ action: 'HOLD UP', economics: { holdValue: 3 } });
  const closed = {
    ...position,
    quantity: 0,
    availableQuantity: 0,
    holdingStatus: 'exited',
    exitFillId: 'filled-sale',
    exitFillAt: observedAt,
  };
  expect(assess({ positionEvidence: evidence([closed]) })).toMatchObject({
    action: 'EXITED',
    exitFillId: 'filled-sale',
  });
  const at = round.expiresAt + 5000;
  const finalMarket = {
    ...market,
    receivedAt: at,
    settledAt: at,
    status: 'finalized',
    result: 'yes',
    settlementPrice: 52_000,
  };
  const final = (rows) =>
    assess({
      market: finalMarket,
      observedAt: at,
      positionEvidence: { ...evidence(rows), observedAt: at },
    });
  expect(final([position])).toMatchObject({
    action: 'SETTLED',
    officialResult: 'yes',
    basis: 'simulated',
  });
  expect(final([closed])).toMatchObject({ action: 'EXITED', officialResult: 'yes' });
  const pending = {
    ...position,
    holdingStatus: 'pending',
    fillId: null,
    fillAt: null,
    quantity: 0,
    availableQuantity: 0,
  };
  const unfilled = {
    ...pending,
    holdingStatus: 'unfilled',
    noFillId: 'entry:no-fill',
    noFillAt: observedAt,
  };
  for (const row of [pending, unfilled]) {
    expect(final([row])).toMatchObject({
      action: 'SETTLED',
      reason: 'market_settled_without_observed_entry_fill',
      fillId: null,
    });
    expect(
      assess({
        market: null,
        observedAt: at,
        positionEvidence: { ...evidence([row]), observedAt: at },
      }),
    ).toMatchObject({
      action: 'PASS',
      basis: 'simulated',
      reason: 'round_closed_without_observed_entry_fill',
    });
  }
  expect(assess({ positionEvidence: evidence([unfilled]) })).toMatchObject({
    action: 'PASS',
    fillId: null,
    reason: 'entry_did_not_fill',
  });
  expect(
    assess({
      market: { ...finalMarket, target: 12345 },
      observedAt: at,
      positionEvidence: { ...evidence([position]), observedAt: at },
    }),
  ).toMatchObject({
    action: 'HOLD — ELEVATED RISK',
    basis: 'simulated',
    officialResult: null,
    economics: { netExitProceeds: null },
  });
  expect(
    assess({
      market: { ...market, status: 'closed' },
      observedAt: at,
      positionEvidence: { ...evidence([position]), observedAt: at },
    }).action,
  ).toBe('HOLD — ELEVATED RISK');
  expect(
    assess({ opening: { ...opening, decision: null }, positionEvidence: evidence([]) }).action,
  ).toBe('WAIT');
  expect(
    assess({
      opening: { ...opening, decision: { ...decision, side: 'PASS' } },
      positionEvidence: evidence([]),
    }).action,
  ).toBe('PASS');
});

it('stamps both receipt and fee availability and excludes reads straddling close or another contract', async () => {
  const read = (value, finish) => {
    const now = jest
      .fn()
      .mockReturnValueOnce(observedAt - 4)
      .mockReturnValue(finish);
    return readRoundExitBook(refreshedMarket(observedAt - 10), {
      now,
      loadBook: () => value,
    });
  };
  expect(await read(book, observedAt)).toMatchObject({
    requestedAt: observedAt - 4,
    availableAt: observedAt,
  });
  expect(await read(book, round.expiresAt)).toBeNull();
  expect(await read({ ...book, ticker: 'another' }, observedAt)).toBeNull();
});
