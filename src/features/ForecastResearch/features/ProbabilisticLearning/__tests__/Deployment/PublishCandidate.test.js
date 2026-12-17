/** @jest-environment node */
import { randomUUID } from 'node:crypto';
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import {
  createOpeningRoundObserver,
  readOpeningPriceInputs,
} from '@/services/research/openingRound/openingRoundObserver.service';
import { startOpeningRoundScheduler } from '@/services/research/openingRound/openingRoundScheduler.service';
import {
  coinbaseFeeds,
  marketStart,
  marketAt,
  patternFeeds,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  getOpeningRound,
  openingRoundDurationMs as duration,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { readShadow, replayOpening } from '@/services/research/probabilistic/opening.repository';
import { readArtifact } from '@/services/research/probabilistic/forecast.service';
import { readSource } from '@/services/research/probabilistic/receipts.repository';
import {
  advanceLearning,
  readModelReport,
} from '@/services/research/probabilistic/learning.repository';
import {
  getKalshiContract,
  getKalshiOutcome,
} from '@/features/MarketData/utils/kalshi/contract.utils';
import { chartCollectorEventVersion } from '@/features/ForecastResearch/features/EvidenceCollection/utils/researchRecorder.utils';

jest.mock('server-only', () => ({}));
jest.mock('@/services/coinbase/coinbaseRecoveryHistory.service', () => ({
  refreshCoinbaseRecoveryHistory: jest.fn(),
}));
jest.mock('@/services/research/roundMonitoring/settlementFeed.service', () => ({
  startSettlementFeed: () => () => {},
  readSettlementSamples: () => [],
}));

// Let the actual scheduler request a training review at an eligible tick.
// Replace process launch with the same worker entry point, using only this
// in-memory database. External feeds and wall-clock timers stay disconnected.
const review = async (client, at) => {
  const now = () => at;
  const learn = jest.fn(() => advanceLearning(client, now));
  const report = jest.fn();
  const failure = jest.fn();
  const stop = startOpeningRoundScheduler({
    now,
    learn,
    report,
    failure,
    schedule: () => ({ unref: () => {} }),
    cancel: () => {},
    startPressure: () => () => {},
    capture: async () => ({ round: getOpeningRound(at), status: 'missed-opening' }),
    checkPrices: async () => {},
    settle: async () => {},
    monitor: async () => {},
    review: async () => {},
    drainFeeds: async () => {},
  });
  await stop();
  expect(learn).toHaveBeenCalledTimes(1);
  const summary = await learn.mock.results[0].value;
  expect(report).not.toHaveBeenCalled();
  expect(failure).not.toHaveBeenCalled();
  return summary;
};

const target = 50_000;
const reference = marketAt(marketStart, target);
const settle = async (repo, round, sign, at) => {
  const market = {
    ...reference,
    startsAt: round.startsAt,
    expiresAt: round.expiresAt,
    ticker: 'KXBTC15M-TEST-' + round.startsAt,
    receivedAt: at,
    settledAt: at,
    status: 'finalized',
    settlementPrice: target + sign,
    result: sign > 0 ? 'yes' : 'no',
  };
  const recorderId = randomUUID();
  await repo.persistChartEvidence([
    {
      version: chartCollectorEventVersion,
      recorderId,
      event: 'outcome',
      eventId: 'chart:' + recorderId + ':' + market.ticker + ':outcome',
      contractTicker: market.ticker,
      contract: getKalshiContract(market),
      outcome: getKalshiOutcome(market, at),
      recordedAt: at,
    },
  ]);
  await repo.maintainRoundReviews();
};

it('publishes at 480 verified receipts, retrains at 576 and keeps the first challenger frozen', async () => {
  const client = createClient({ url: ':memory:' });
  let clock = marketStart - 60_000;
  try {
    const repo = createResearchRepository({ client, now: () => clock });
    await repo.initialize();
    const observer = createOpeningRoundObserver(repo);
    const observe = async (round, step, pattern = false) => {
      clock = round.startsAt - 60_000;
      const evidence = {
        marketData: (pattern ? patternFeeds : coinbaseFeeds)(clock, target, step),
      };
      const record = await observer.predictNext(
        clock,
        () => readOpeningPriceInputs(clock, evidence),
        evidence,
      );
      if (pattern) expect(record.decision.modelVersion).toBe('coinbase-opening-path-v2');
      else expect(record).toBeNull();
      const shadow = await readShadow(client, round.startsAt, clock);
      expect(shadow.valid).toBe(true);
      clock = round.startsAt + 100;
      await repo.observeOpeningRound({ round, observedAt: clock });
      return shadow;
    };
    // Pre-opening decisions occur before the preceding outcome is published.
    // Introduce a different success rate in the next expanding training slice.
    let prior;
    for (let i = 0; i < 480; i++) {
      const round = getOpeningRound(marketStart + i * duration);
      const step = i % 2 ? 1 : -1;
      const packet = await observe(round, step);
      expect(packet.direction).toBeNull();
      if (prior) {
        clock = prior.round.expiresAt + 1000;
        await settle(repo, prior.round, prior.sign, clock);
      }
      prior = { round, sign: i >= 192 && i < 288 && i % 4 === 0 ? -step : step };
    }
    clock = prior.round.expiresAt + 1000;
    await settle(repo, prior.round, prior.sign, clock);
    clock = prior.round.expiresAt + 60_000;
    const first = await review(client, clock);
    expect(first).toMatchObject({ status: 'ready', eligible: 480, change: { action: 'shadow' } });
    const { id, effective } = first.change;
    const frozen = await readArtifact(client, id, clock);
    expect(frozen.model.publishedAt).toBe(clock);
    await expect(readArtifact(client, id, clock - 1)).rejects.toThrow();
    clock += 10_000;
    expect((await review(client, clock)).change).toBeUndefined();
    const delayed = getOpeningRound(effective);
    const initial = await observe(delayed, 1);
    expect(initial).toMatchObject({
      role: 'shadow',
      artifactId: id,
      training: { publishedAt: frozen.model.publishedAt },
    });
    expect(initial.probabilityUp).toEqual(expect.any(Number));
    // This first shadow call's favorable outcome will arrive after maturity.
    // The other 95 settle promptly and cannot yet trigger another fit.
    prior = null;
    for (let i = 1; i < 96; i++) {
      const round = getOpeningRound(effective + i * duration);
      const step = i % 2 ? 1 : -1;
      expect((await observe(round, step)).artifactId).toBe(id);
      if (prior) {
        clock = prior.round.expiresAt + 1000;
        await settle(repo, prior.round, prior.sign, clock);
      }
      prior = { round, sign: step };
    }
    clock = prior.round.expiresAt + 1000;
    await settle(repo, prior.round, prior.sign, clock);
    clock = prior.round.expiresAt + 60_000;
    expect(await review(client, clock)).toMatchObject({ eligible: 575, status: 'collecting' });
    clock = delayed.expiresAt + 86_400_000 + 1000;
    await settle(repo, delayed, initial.direction === 'UP' ? 1 : -1, clock);
    clock += 59_000;
    const second = await review(client, clock);
    expect(second).toMatchObject({ eligible: 576, status: 'ready' });
    expect(second.change).toBeUndefined();
    const summary = await readModelReport(client, clock);
    expect(summary.history).toHaveLength(1);
    expect(summary.evaluations.map((entry) => entry.examples)).toEqual([576, 480]);
    expect(summary.training.validation.selected.scored).toBe(192);
    expect(summary.candidate.v3Issued).toBe(96);
    expect(summary.overall.valid).toBe(576);
    expect(summary.recovery.simulation.netProfit).toBeNull();
    const refresh = await readArtifact(client, summary.evaluations[0].id, clock);
    expect(refresh.model.trainingEnd).toBeGreaterThan(frozen.model.trainingEnd);
    expect(frozen.model.weights).toContainEqual(expect.any(Number));
    expect(refresh.model.weights).toContainEqual(expect.any(Number));
    expect(refresh.model.weights).not.toEqual(frozen.model.weights);
    expect(await readSource(client, refresh.model.trainingCohortHash)).toHaveLength(576);
    expect((await readArtifact(client, id, clock)).model).toEqual(frozen.model);

    // The refreshed offline fit may not replace the incumbent or the registered
    // shadow, even after crossing another full decision window.
    const next = getOpeningRound(getOpeningRound(clock).expiresAt);
    const later = await observe(next, 1, true);
    expect(later).toMatchObject({
      role: 'shadow',
      artifactId: id,
      v2Version: 'coinbase-opening-path-v2',
    });
    expect(await replayOpening(client, effective)).toMatchObject({
      status: 'exact',
      direction: initial.direction,
      probabilityUp: initial.probabilityUp,
    });
    expect(await replayOpening(client, next.startsAt)).toMatchObject({ status: 'exact' });
    // Wait until all 96 completed labels are mature for the sequential check.
    const mature = await readModelReport(client, prior.round.expiresAt + 86_400_000);
    expect(mature.candidate.newCoverage.scored).toBe(96);
    expect(mature.assessment.novel.scored).toBe(96);
    expect(mature.assessment.novel.correct).toBe(mature.candidate.newCoverage.correct - 1);
  } finally {
    client.close();
  }
}, 120_000);
