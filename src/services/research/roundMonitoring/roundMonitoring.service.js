import 'server-only';
import { readWebMonitoringInputs } from '../openingRound/openingRound.service';
import { fetchKalshiMarket } from '@/services/kalshi/kalshi.service';
import { createLiveChartSession } from '@/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '@/features/Forecasting/features/TechnicalForecast/utils/technicalStructure.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createRoundMonitor } from './roundMonitor.service';
import { readRoundExitBook } from './roundPositionEvidence.service';
import {
  readOpeningRound,
  readRoundPositionEvidence,
  appendRoundAssessment,
  nextRoundForSettlement,
} from '../research.repository';

export const createWebRoundMonitoring = ({
  repository = {
    readOpeningRound,
    readRoundPositionEvidence,
    appendRoundAssessment,
    nextRoundForSettlement,
  },
  loadFeeds = readWebMonitoringInputs,
  loadBook = readRoundExitBook,
  loadMarket = fetchKalshiMarket,
  now = Date.now,
  policy = undefined,
} = {}) => {
  const chart = createLiveChartSession();
  const structure = createTechnicalStructureTracker();
  const monitor = createRoundMonitor({ repository, loadBook, loadMarket, now, policy });
  let pending = null;
  const drive = async (schedule) => {
    const at = now();
    const round = getOpeningRound(at);
    const opening = await repository.readOpeningRound(round, at);
    if (!opening?.technical) return null;
    const input = await loadFeeds(schedule);
    const observedAt = now();
    if (observedAt >= round.expiresAt) return null;
    const sample = chart({ now: observedAt, ...input.evidence });
    const prices = chart.getObservedPrices();
    const evidence = structure.observe(prices, input.evidence.marketData.structureHistory);
    const market = input.markets.find(
      (item) =>
        item.startsAt === round.startsAt &&
        item.expiresAt === round.expiresAt &&
        (!opening.decision?.reference || item.ticker === opening.decision.reference.ticker),
    );
    const result = await monitor.observe({
      sample,
      market,
      opening,
      structure: evidence,
      observedPrices: prices,
      marketAvailableAt: input.marketAvailableAt,
    });
    if (result && market) schedule(() => monitor.refreshExitBook(result, market));
    return result;
  };
  return (schedule) => {
    schedule(() => monitor.checkSettlement().catch(() => {}));
    const key = getOpeningRound(now()).key;
    if (pending?.key !== key) {
      const job = drive(schedule).finally(() => {
        if (pending?.job === job) pending = null;
      });
      pending = { key, job };
    }
    return pending.job;
  };
};

export const advanceWebRoundMonitoring = createWebRoundMonitoring();
