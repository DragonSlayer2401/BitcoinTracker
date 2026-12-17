import 'server-only';
import { readWebMonitoringInputs } from '../openingRound/openingRound.service';
import { fetchKalshiMarket } from '@/services/kalshi/kalshi.service';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { createRoundMonitor, coinbaseMonitorArchive } from './roundMonitor.service';
import { checkForecastJournalPrices } from '../forecastJournal/forecastJournalRecording.service';
import {
  readOpeningRound,
  hasRecoveryOpening,
  recordRecoveryObservation,
  appendRoundAssessment,
  nextRoundForSettlement,
} from '../research.repository';

const createWebRoundService = ({
  repository = {
    readOpeningRound,
    hasRecoveryOpening,
    recordRecoveryObservation,
    appendRoundAssessment,
    nextRoundForSettlement,
  },
  loadFeeds = readWebMonitoringInputs,
  loadMarket = fetchKalshiMarket,
  now = Date.now,
  recoveryArchive = coinbaseMonitorArchive,
} = {}) => {
  const monitor = createRoundMonitor({
    repository,
    loadMarket,
    now,
    recoveryArchive,
  });
  let pending = null;
  const drive = async (schedule) => {
    const at = now();
    const round = getOpeningRound(at);
    const restoring = monitor.prepareHistory(schedule);
    const opening = await repository.readOpeningRound(round, at);
    if (!opening?.technical && !(await repository.hasRecoveryOpening?.(round, at))) return null;
    if (now() >= round.expiresAt) return null;
    const live = loadFeeds(schedule);
    let waitForHistory;
    if (restoring) {
      // A quick Coinbase candle response can inform the first visit.
      // Leave time to store a pre-close observation when settlement is imminent.
      let timeout;
      waitForHistory = Promise.race([
        restoring,
        new Promise((resolve) => {
          timeout = setTimeout(resolve, Math.min(750, Math.max(0, round.expiresAt - now() - 350)));
        }),
      ]).finally(() => clearTimeout(timeout));
    }
    const [received] = await Promise.all([live, waitForHistory]);
    const input = received.latest?.() ?? received;
    const observedAt = now();
    if (observedAt >= round.expiresAt) return null;
    const market = input.markets.find(
      (item) =>
        item.startsAt === round.startsAt &&
        item.expiresAt === round.expiresAt &&
        (!opening?.decision?.reference || item.ticker === opening.decision.reference.ticker),
    );
    return monitor.observeFeeds({
      observedAt,
      evidence: input.evidence,
      market,
      opening,
      marketAvailableAt: input.marketAvailableAt,
      schedule,
    });
  };
  const observe = (schedule) => {
    const key = getOpeningRound(now()).key;
    if (pending?.key !== key) {
      const job = drive(schedule).finally(() => {
        if (pending?.job === job) pending = null;
      });
      pending = { key, job };
    }
    return pending.job;
  };
  const advance = (schedule) => {
    schedule(() => monitor.checkSettlement().catch(() => {}));
    return observe(schedule);
  };
  return { observe, advance, checkSettlement: monitor.checkSettlement };
};

export const createWebRoundMonitoring = (options) => createWebRoundService(options).advance;
const webRoundService = createWebRoundService();
export const checkScheduledRoundSettlement = webRoundService.checkSettlement;
export const observeScheduledRound = webRoundService.observe;
export const advanceWebRoundMonitoring = (schedule) => {
  schedule(checkForecastJournalPrices);
  return webRoundService.advance(schedule);
};
