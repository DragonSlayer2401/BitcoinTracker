import { createOpeningReference, getOpeningRound } from '../../utils/roundOpening.utils';
import { marketStart, marketAt } from '../helpers/openingFixtures';

const round = getOpeningRound(marketStart);

it('uses one source-independent 15-minute schedule through rollover and rejects invalid clocks', () => {
  expect(getOpeningRound(round.expiresAt - 1)).toEqual(round);
  expect(getOpeningRound(round.expiresAt)).toEqual({
    key: expect.not.stringMatching(round.key),
    startsAt: round.expiresAt,
    expiresAt: round.expiresAt + 900000,
  });
  for (const at of [null, NaN, 1.5, -1, 8640000000000000]) expect(getOpeningRound(at)).toBeNull();
});

it('binds only the Kalshi contract that was received by the scheduled decision', () => {
  const market = marketAt(marketStart, 50000);
  const reference = createOpeningReference(round, market, marketStart, marketStart);
  expect(reference).toMatchObject({
    ticker: market.ticker,
    target: 50000,
    closingWindow: market.specification.closingWindow,
  });
  expect(createOpeningReference(round, market, marketStart + 1, marketStart)).toBeNull();
  expect(
    createOpeningReference(
      round,
      { ...market, startsAt: round.expiresAt },
      marketStart,
      marketStart,
    ),
  ).toBeNull();
});
