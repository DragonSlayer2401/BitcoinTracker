import { createKalshiReferenceNormalizer } from '@/services/kalshi/ingestion/kalshiReference.utils';
import { getKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';
import {
  selectSettlementSlots,
  verifySettlementRules,
} from '../../utils/kalshi/settlementEvidence.utils';

const market = createSpecifiedMarket({ roundingRuleEvidence: null, quantityRuleEvidence: null });
const close = market.expiresAt;
const start = close - 60_000;
const first = start + 1000;
const capture = (receivedAt, payload, normalizer = createKalshiReferenceNormalizer()) =>
  normalizer.apply({
    kind: 'benchmark-rest',
    resourcePath: '/cfbenchmarks/values?id=BRTI',
    receivedAt,
    rawPayload: JSON.stringify({ data: { payload } }),
  }).observations;
const select = (observations, asOf, contract = market) =>
  selectSettlementSlots({ contract, observations, asOf });

test('published cent target and actual quarter-hour rule text bind the market independently of trading metadata', () => {
  expect(market.specification.actionable).toBe(false);
  expect(verifySettlementRules({ contract: getKalshiContract(market), asOf: first })).toEqual({
    status: 'verified',
    reason: null,
    amendmentCutoffAt: market.specification.timestamps.expirationAt,
  });
  expect(select([], start)).toMatchObject({
    knownSlots: [],
    missingTimes: [],
    futureTimes: expect.arrayContaining([first, close]),
  });
  expect(select([], start).futureTimes).toHaveLength(60);
  expect(select([], close).missingTimes).toHaveLength(60);
  expect(select([], close).futureTimes).toHaveLength(0);
});

test.each([
  [
    'a different ticker',
    (spec) => {
      spec.marketTicker = spec.eventTicker + '-01';
    },
  ],
  [
    'a different target',
    (spec) => {
      spec.target.value = '50000.01';
    },
  ],
  [
    'a fractional-cent target',
    (spec) => {
      spec.target.value = '50000.000001';
    },
  ],
  [
    'an unrelated source',
    (spec) => {
      spec.referenceSource.index = 'BRR';
    },
  ],
  [
    'a time inconsistent with the market',
    (spec) => {
      spec.ruleText.primary = spec.ruleText.primary.replace('7:00 PM', '7:15 PM');
    },
  ],
  [
    'a changed secondary rule',
    (spec) => {
      spec.ruleText.secondary += ' Modified.';
    },
  ],
  [
    'an unknown resolution convention',
    (spec) => {
      spec.tieResult = 'NO';
    },
  ],
  [
    'unknown contingency language',
    (spec) => {
      delete spec.contingency.postExpirationRevisions;
    },
  ],
  [
    'an inclusive starting tick',
    (spec) => {
      spec.closingWindow.startInclusive = true;
    },
  ],
  [
    'the wrong opening reference window',
    (spec) => {
      spec.referenceWindow.endAt += 1000;
    },
  ],
  [
    'a fabricated source URL',
    (spec) => {
      spec.sources.find((source) => source.id === 'kalshi-series').url += 'X';
    },
  ],
  [
    'a future metadata receipt',
    (spec) => {
      spec.sources[0].retrievedAt = first + 1;
    },
  ],
  [
    'a later edition of the market',
    (spec) => {
      spec.sources[1].documentVersion = new Date(first + 1).toISOString();
    },
  ],
  [
    'a future terms review',
    (spec) => {
      spec.sources.find((source) => source.id === 'kalshi-contract-terms').retrievedOn =
        '2026-11-07';
    },
  ],
  [
    'omitted source rules',
    (spec) => {
      spec.sources = spec.sources.filter((entry) => entry.id !== 'kalshi-contract-terms');
    },
  ],
  [
    'a reported exchange-index conflict',
    (spec) => {
      spec.verification.reasons.push('conflicting_exchange_index');
    },
  ],
])('rejects %s without producing any slots', (_name, change) => {
  const contract = JSON.parse(JSON.stringify(market));
  change(contract.specification);
  expect(select([], first, contract)).toMatchObject({ status: 'unavailable', knownSlots: [] });
});

test('a copied future market snapshot and a synthetic assertion about halfway rounding remain unverified', () => {
  expect(select([], market.receivedAt - 1)).toMatchObject({
    reason: 'market_specification_not_available_at_cutoff',
  });
  expect(select([], first, createSpecifiedMarket())).toMatchObject({
    reason: 'unverified_settlement_rules',
  });
});

test('the source tick, exact decimal and local availability determine enrollment in the 60-second grid', () => {
  const late = first + 1200;
  const rows = capture(late, [
    { time: start, value: '30' },
    { time: first, value: '5.000000000000000001E4' },
    { time: first + 200, value: '777' },
    { time: first + 1000, value: '83', repeatOfPreviousValue: true },
  ]);
  const earlier = select(rows, first + 1000);
  expect(earlier.knownSlots).toEqual([]);
  expect(earlier.missingTimes).toEqual([first, first + 1000]);
  const same = select([...rows, ...rows], late);
  expect(same.knownSlots).toEqual([
    expect.objectContaining({
      observedAt: first,
      value: '50000.00000000000001',
      receivedAt: late,
      availableAt: late,
      revisionId: 'cf-brti:' + first + ':1',
    }),
  ]);
  expect(same.missingTimes).toEqual([first + 1000]);
  expect(same.futureTimes).toHaveLength(58);
  expect(
    select(capture(close + 12, [{ time: close, value: '123' }]), close + 12).knownSlots[0]
      .observedAt,
  ).toBe(close);
});

test('the newest documented source amendment supersedes earlier values only once available', () => {
  const normalizer = createKalshiReferenceNormalizer();
  const received = first + 50;
  const amendedAt = first + 80;
  const revisedReceipt = first + 175;
  const original = capture(received, [{ time: first, value: '50000' }], normalizer);
  const revision = capture(
    revisedReceipt,
    [{ time: first, value: '49999.99', amendTime: amendedAt }],
    normalizer,
  );
  const staleCopy = capture(revisedReceipt + 10, [{ time: first, value: '50000' }], normalizer);
  const inputs = [...staleCopy, ...revision, ...original];
  expect(select(inputs, revisedReceipt - 1).knownSlots[0]).toMatchObject({
    value: '50000',
    sourceAmendedAt: null,
  });
  expect(select(inputs, revisedReceipt + 10).knownSlots[0]).toMatchObject({
    value: '49999.99',
    sourceAmendedAt: amendedAt,
    receivedAt: revisedReceipt,
    revisionId: 'cf-brti:' + first + ':2',
  });
  const repeated = capture(
    first + 300,
    [{ time: first, value: '49999.99', amendTime: first + 250, repeatOfPreviousValue: true }],
    normalizer,
  );
  expect(select([...inputs, ...repeated], first + 300)).toMatchObject({
    knownSlots: [],
    missingTimes: [first],
  });
});

test('contradictory original prints or amendments with the same source clock block comparison', () => {
  const originals = capture(first + 10, [
    { time: first, value: '50000' },
    { time: first, value: '49999.99' },
  ]);
  expect(select(originals, first + 10)).toMatchObject({
    reason: 'conflicting_reference_observations',
    conflictingTimes: [first],
    knownSlots: [],
    missingTimes: [first],
  });
  const corrected = capture(first + 20, [{ time: first, value: '49000', amendTime: first + 15 }]);
  const amended = select([...originals, ...corrected], first + 20);
  expect(amended.knownSlots[0].value).toBe('49000');
  const conflict = capture(first + 25, [{ time: first, value: '49500', amendTime: first + 15 }]);
  expect(select([...corrected, ...conflict], first + 25).conflictingTimes).toEqual([first]);
});

test('the documented administrative expiration bounds source revisions independently of calculation and local receipt', () => {
  const deadline = market.specification.timestamps.expirationAt;
  const original = { time: first, value: '50000' };
  const atDeadline = { time: first, value: '100', amendTime: deadline };
  const tooLate = { time: first, value: '99999', amendTime: deadline + 1 };
  const inputs = capture(deadline + 10, [original, atDeadline, tooLate]);
  expect(select(inputs, deadline + 10).knownSlots).toEqual([
    expect.objectContaining({ value: '100', sourceAmendedAt: deadline }),
  ]);
  expect(select(inputs, deadline + 9).knownSlots).toEqual([]);
});

test('missing actual expiration cannot select a post-close amendment under a guessed deadline', () => {
  const raw = createMarketMetadata({ expiration_time: null });
  const contract = createSpecifiedMarket({ raw, roundingRuleEvidence: null });
  expect(verifySettlementRules({ contract, asOf: first }).amendmentCutoffAt).toBeNull();
  const original = capture(first + 20, [{ time: first, value: '50000' }]);
  expect(select(original, first + 20, contract).knownSlots[0].value).toBe('50000');
  const preClose = capture(close + 5, [{ time: first, value: '49990', amendTime: close }]);
  expect(select([...original, ...preClose], close + 5, contract).knownSlots[0].value).toBe('49990');
  const postClose = capture(close + 10, [{ time: first, value: '40000', amendTime: close + 1 }]);
  expect(select([...original, ...postClose], close + 10, contract)).toMatchObject({
    status: 'unavailable',
    reason: 'unverified_amendment_cutoff',
    conflictingTimes: [first],
  });
});

test('archived projections need exact source decimals, a known recording and the observation availability clock', () => {
  const row = {
    kind: 'reference',
    sourceId: 'cf-brti',
    instrument: 'BRTI',
    currency: 'USD',
    id: 'capture:1:0',
    recordingId: 'recording-1',
    provenance: 'original-recording',
    eventAt: first,
    receivedAt: first + 5,
    availableAt: first + 10,
    price: '50000.12',
    amendedAt: null,
    repeatOfPreviousValue: false,
    receiptKind: 'batch',
  };
  expect(select([row], first + 9).missingTimes).toEqual([first]);
  expect(select([row], first + 10).knownSlots[0]).toMatchObject({
    observedAt: first,
    value: '50000.12',
    availableAt: first + 10,
  });
  for (const overrides of [
    { price: 50000.12 },
    { provenance: 'retrospective-history' },
    { sourceId: 'coinbase-btc-usd' },
    { recordingId: null },
    { receiptKind: 'unknown' },
  ]) {
    expect(select([{ ...row, ...overrides }], first + 10).missingTimes).toEqual([first]);
  }
  const next = {
    ...row,
    eventAt: first + 1000,
    receivedAt: first + 1005,
    availableAt: first + 1010,
  };
  expect(select([row, next], first + 1009).knownSlots[0].value).toBe('50000.12');
  expect(select([row, next], first + 1010).reason).toBe('conflicting_reference_record_identity');
  expect(select([{ ...row, provenance: 'synthetic-fixture' }], first + 10).reason).toBe(
    'reference_provenance_mismatch',
  );
});

test('an unavailable entitlement, a repeated calculation and a local gap cannot establish a source-agency outage', () => {
  const rows = capture(first + 5, [{ time: first, value: '50000', repeatOfPreviousValue: true }]);
  expect(select(rows, first + 5)).toMatchObject({
    status: 'available',
    knownSlots: [],
    missingTimes: [first],
  });
  for (const sourceAgencyStatus of [
    'confirmed_outage',
    'under_review',
    'indeterminate',
    'unauthorized',
  ]) {
    expect(
      selectSettlementSlots({
        contract: market,
        asOf: first + 5,
        observations: rows,
        sourceAgencyStatus,
      }),
    ).toMatchObject({ status: 'unavailable', knownSlots: [] });
  }
});

test('a synthetic source cannot fill an original-recording slot and a future cohort mismatch cannot leak into the cutoff', () => {
  const synthetic = capture(first + 5, [{ time: first, value: '50000.25' }]).map((row) => ({
    ...row,
    provenance: 'synthetic-fixture',
  }));
  expect(select(synthetic, first + 4)).toMatchObject({
    status: 'available',
    missingTimes: [first],
  });
  expect(select(synthetic, first + 5)).toMatchObject({
    status: 'unavailable',
    reason: 'reference_provenance_mismatch',
  });
  expect(
    selectSettlementSlots({
      contract: market,
      asOf: first + 5,
      observations: synthetic,
      provenance: 'synthetic-fixture',
    }).knownSlots[0].value,
  ).toBe('50000.25');
});
