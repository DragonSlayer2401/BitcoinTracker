import { getRoundCallStatus, getEarlySaleDeadline } from '../../utils/roundCallStatus.utils';
import { getOpeningRound } from '../../utils/roundSchedule.utils';
import { marketAt, marketStart } from '../helpers/openingFixtures';

const round = getOpeningRound(marketStart);

it.each([
  [0.5, 'supported', false],
  [0.51, 'weakening', false],
  [0.75, 'confirmed-reversal', false],
  [0.89, 'confirmed-reversal', false],
  [0.9, 'confirmed-reversal', true],
])('uses a supported lower bound of %s even with a high point estimate', (lower, status, sale) => {
  const at = round.expiresAt - 1000;
  const market = marketAt(at, 50000);
  const settlementRisk = {
    version: 'coinbase-minute-close-risk-v1',
    sourceId: 'coinbase-btc-usd',
    anchorAt: at,
    side: 'UP',
    status: 'available',
    sampleCount: 100,
    adverseProbability: 0.95,
    adverseProbabilityLowerBound: lower,
  };
  expect(getRoundCallStatus({ side: 'UP', settlementRisk })).toBe(status);
  expect(getEarlySaleDeadline('UP', settlementRisk, market, at)).toBe(
    sale ? round.expiresAt : null,
  );
});
