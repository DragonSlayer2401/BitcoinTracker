import 'server-only';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { checkpointAt } from '@/features/Forecasting/features/ContextualForecast/utils/contextTiming.utils';
import { readPublishedTarget } from '@/features/Forecasting/features/ContextualForecast/utils/contextForecast.utils';
import { readExecutableQuote } from '@/features/ForecastResearch/features/RecoveryResearch/utils/executionSimulation.utils';
import { readRoundPressure, readRoundContextTape } from '@/services/coinbase/roundPressure.service';
import { readOpeningPriceInputs } from '../openingRound/openingRoundObserver.service';
import { freezePacket } from '../probabilistic/receipts.repository';
import { getIndicatorSnapshot } from '@/features/Forecasting/features/TechnicalForecast/utils/structureHistory.utils';

// One observer per owner. The feed refresh is asynchronous. Always time the
// actual first usable packet and let the database arbitrate concurrent writers.
export const createCheckpointObserver = ({
  read,
  write,
  now = Date.now,
  pressure = readRoundPressure,
  tape = readRoundContextTape,
}) => {
  const completed = new Map();
  let previousMinutes = null;
  const observe = async (round, at, schedule) => {
    const start = round.startsAt;
    const saved = completed.get(start) ?? new Set();
    completed.set(start, saved);
    const due = checkpointAt(start, at);
    if ((!due || saved.has(due)) && (at < start || saved.has('target'))) {
      // The minute ending at T can publish just after the opening packet.
      if (at >= start && at < start + 5000) read(schedule);
      return;
    }
    const { observedAt: decisionAt, evidence, markets, marketAvailableAt } = read(schedule);
    const market = markets.find(
      (m) =>
        m.startsAt === start &&
        m.expiresAt === round.expiresAt &&
        m.receivedAt <= marketAvailableAt &&
        marketAvailableAt <= decisionAt,
    );
    const known = readPublishedTarget({ round, market, marketAvailableAt, decisionAt });
    const requests = [checkpointAt(start, decisionAt), known ? 'target' : null].filter(
      (name) => name && !saved.has(name),
    );
    if (!requests.length) return;
    const input = readOpeningPriceInputs(decisionAt, evidence);
    if (!input.sample?.issue) return;
    const packet = freezePacket(
      round,
      decisionAt,
      { ...evidence, ...input, marketPressure: pressure(decisionAt) },
      null,
      null,
    );
    if (!packet.observedPrices?.snapshot) return;
    if (
      previousMinutes?.decisionAt < decisionAt &&
      decisionAt - previousMinutes.decisionAt < 3600000
    )
      packet.previousMinutes = previousMinutes;
    // Retain first known clocks for unchanged values only. The existing
    // history merger applies withdrawals, gaps and revisions at their receipt.
    const view = getIndicatorSnapshot(
      packet.observedPrices.snapshot,
      packet.marketData,
      packet.historyMinutes,
      packet.previousMinutes,
    );
    previousMinutes = { ...view, bars: { 60: view.bars[60].slice(-60) } };
    packet.tape = tape?.(decisionAt) ?? null;
    if (known) {
      packet.market = market;
      packet.marketAvailableAt = marketAvailableAt;
      packet.executionQuote = readExecutableQuote(market, decisionAt, marketAvailableAt);
    }
    for (const name of requests) if (await write(packet, name)) saved.add(name);
  };
  return async (schedule) => {
    const at = now();
    const current = getOpeningRound(at);
    for (const key of completed.keys()) if (key < current.startsAt) completed.delete(key);
    if (current.expiresAt - at <= 60000)
      await observe(getOpeningRound(current.expiresAt), at, schedule);
    // A delayed publication belongs to the still-open contract, even when
    // the following round has started collecting its own pre-open evidence.
    if (now() < current.expiresAt) await observe(current, at, schedule);
  };
};
