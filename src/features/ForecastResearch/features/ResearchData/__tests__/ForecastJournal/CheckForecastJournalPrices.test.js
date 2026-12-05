/** @jest-environment node */
import { createForecastJournalPriceChecker } from '@/services/research/forecastJournal/forecastJournalRecording.service';

jest.mock('server-only', () => ({}));

it('shares a price check across heartbeats and retries after a failed history request', async () => {
  let at = Date.UTC(2026, 11, 3, 0, 15);
  const round = { startsAt: at - 900_000, expiresAt: at, ticker: 'KXBTC15M-26DEC021915-15' };
  const nextRound = jest.fn().mockResolvedValue(round);
  const history = { ...round, throughAt: at, highYesBps: 8500, lowYesBps: 200, complete: true };
  const loadPrices = jest
    .fn()
    .mockRejectedValueOnce(new Error('Try again'))
    .mockResolvedValue(history);
  const savePrices = jest.fn();
  const check = createForecastJournalPriceChecker({
    nextRound,
    loadPrices,
    savePrices,
    now: () => at,
  });

  const first = check();
  expect(check()).toBe(first);
  await expect(first).rejects.toThrow('Try again');
  await check();
  expect(nextRound).toHaveBeenCalledTimes(1);
  expect(savePrices).not.toHaveBeenCalled();

  at += 15_000;
  await check();
  expect(loadPrices).toHaveBeenLastCalledWith({ ...round, asOf: at });
  expect(savePrices).toHaveBeenCalledWith(history);

  at += 15_000;
  nextRound.mockResolvedValue(null);
  await check();
  expect(savePrices).toHaveBeenCalledTimes(1);
  expect(loadPrices).toHaveBeenCalledTimes(2);
});
