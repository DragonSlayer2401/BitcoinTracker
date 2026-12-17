import 'server-only';
import { fetchKalshiRoundPriceHistory } from '@/services/kalshi/history/kalshiRoundPriceHistory.service';
import {
  nextForecastJournalPriceCheck,
  recordForecastJournalPrices,
  maintainRoundReviews,
  persistChartEvidence,
} from '../research.repository';
import { randomUUID } from 'node:crypto';
import { fetchKalshiRoundMarket } from '@/services/kalshi/kalshi.service';
import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { chartCollectorEventVersion } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';

// The database assigns each round to one checker. Web heartbeats and the local
// timer can also share an in-flight check without repeatedly opening a transaction.
export const createForecastJournalPriceChecker = ({
  nextRound = nextForecastJournalPriceCheck,
  loadPrices = (round) => fetchKalshiRoundPriceHistory({ ...round, includeMinutes: true }),
  savePrices = recordForecastJournalPrices,
  now = Date.now,
} = {}) => {
  let inFlight;
  let nextCheckAt = 0;
  const check = async () => {
    const round = await nextRound();
    if (round) await savePrices(await loadPrices({ ...round, asOf: now() }));
  };
  return () => {
    if (inFlight) return inFlight;
    const at = now();
    if (at < nextCheckAt) return Promise.resolve();
    nextCheckAt = at + 15_000;
    inFlight = check().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  };
};

export const checkForecastJournalPrices = createForecastJournalPriceChecker();

export const createRoundReviewRecorder = ({
  maintain = maintainRoundReviews,
  loadMarket = fetchKalshiRoundMarket,
  save = persistChartEvidence,
  now = Date.now,
} = {}) => {
  const recorderId = randomUUID();
  return async () => {
    const round = await maintain();
    if (!round) return;
    const market = await loadMarket(round);
    const recordedAt = now();
    const outcome = getKalshiOutcome(market, recordedAt);
    if (!outcome || market.startsAt !== round.startsAt || market.expiresAt !== round.expiresAt)
      return;
    await save([
      {
        version: chartCollectorEventVersion,
        recorderId,
        event: 'outcome',
        eventId: 'chart:' + recorderId + ':' + market.ticker + ':outcome',
        contractTicker: market.ticker,
        contract: getKalshiContract(market),
        outcome,
        recordedAt,
      },
    ]);
  };
};

export const recordScheduledReviews = createRoundReviewRecorder();
