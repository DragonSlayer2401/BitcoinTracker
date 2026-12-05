import { parseKalshiUtcTimestamp } from '@/features/MarketData/utils/kalshi/marketSpecification.utils';
import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { parseKalshiMarket, parseKalshiSeries } from '@/services/kalshi/kalshi.validation';
import {
  createMarketMetadata,
  createRoundingRuleEvidence,
  createSeriesMetadata,
  createSpecifiedMarket,
  marketNow,
} from '../helpers/marketRulesFixtures';
import { isTradableMarketSpecification } from '@/utils/tradingDomain.utils';

test('a live market can report fractional size rules before its settlement midpoint rule is verified', () => {
  const raw = createMarketMetadata({ expiration_time: undefined });
  const contract = parseKalshiMarket(raw, parseKalshiSeries(createSeriesMetadata()), marketNow);
  expect(contract.specification.quantityRules).toMatchObject({
    minimum: '1',
    step: '1',
    source: { kind: 'official', url: 'https://docs.kalshi.com/changelog' },
  });
  expect(contract.specification.rounding).toMatchObject({ halfway: 'unspecified', source: null });
});

test('an older contract without a saved market specification can still read its official outcome', () => {
  const { specification: _specification, ...legacy } = getKalshiContract(createSpecifiedMarket());
  const settledAt = legacy.expiresAt + 60_000;
  expect(
    getKalshiOutcome(
      {
        ...legacy,
        status: 'settled',
        result: 'yes',
        settlementPrice: legacy.target,
        settledAt,
        receivedAt: settledAt,
      },
      settledAt,
    ),
  ).toMatchObject({ result: 'yes', status: 'observed' });
});

test('unknown midpoint rules keep the market specification unverified elsewhere on the price grid', () => {
  const contract = createSpecifiedMarket({ roundingRuleEvidence: null });
  expect(contract.specification.verification.reasons).toContain('unverified_halfway_rounding');
  expect(contract.specification.actionable).toBe(false);
  expect(
    isTradableMarketSpecification({
      ...contract.specification,
      actionable: true,
      verification: { status: 'verified', reasons: [] },
    }),
  ).toBe(false);
});

test.each([
  { version: 'kalshi-rounding-rule-evidence-v0' },
  { marketTicker: 'KXBTC15M-OTHER-00' },
  { halfway: 'half-down' },
  { source: null },
])('invalid midpoint evidence stays unavailable (%j)', (overrides) => {
  const raw = createMarketMetadata();
  const now = Date.parse(raw.open_time) + 360_000;
  const contract = createSpecifiedMarket({
    raw,
    now,
    roundingRuleEvidence: createRoundingRuleEvidence(raw, now, overrides),
  });
  expect(contract.specification.rounding).toMatchObject({ halfway: 'unspecified', source: null });
  expect(contract.specification.verification.reasons).toContain('unverified_halfway_rounding');
  expect(isTradableMarketSpecification(contract.specification)).toBe(false);
});

test.each([
  Date.UTC(2026, 10, 6, 23, 45),
  Date.UTC(2026, 11, 31, 23, 45),
  Date.UTC(2026, 2, 8, 6, 45),
  Date.UTC(2026, 10, 1, 5, 45),
])(
  'UTC date and Eastern daylight-saving boundaries preserve the actual 15-minute windows (%s)',
  (startsAt) => {
    const market = createSpecifiedMarket({ raw: createMarketMetadata({ startsAt }) });
    expect(market.rulesVerified).toBe(true);
    expect(market.specification.timestamps).toMatchObject({
      opensAt: startsAt,
      closesAt: startsAt + 900_000,
      expectedExpirationAt: startsAt + 1_200_000,
    });
    expect(market.specification.referenceWindow).toMatchObject({
      startAt: startsAt - 60_000,
      endAt: startsAt,
    });
    expect(market.specification.closingWindow).toMatchObject({
      startAt: startsAt + 840_000,
      endAt: startsAt + 900_000,
    });
    expect(market.specification.timestamps.expirationAt).toBeGreaterThan(market.expiresAt);
  },
);
