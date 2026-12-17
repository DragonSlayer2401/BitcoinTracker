/** @jest-environment node */
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import { createCheckpointObserver } from '@/services/research/contextual/checkpointObserver.service';
import { createWebRoundMonitoring } from '@/services/research/roundMonitoring/roundMonitoring.service';
import { readRecoveryReport } from '@/services/research/roundMonitoring/recovery.repository';
import { readOpeningPriceInputs } from '@/services/research/openingRound/openingRoundObserver.service';
import { getOpeningRound } from '../../../RoundForecast/utils/roundSchedule.utils';
import { createNextRoundTechnical } from '../../../RoundForecast/utils/nextRoundTrend.utils';
import {
  marketStart,
  patternFeeds,
} from '../../../RoundForecast/__tests__/helpers/openingFixtures';
import { createSpecifiedMarket } from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import {
  assessContextRecovery,
  contextMonitorVersion,
} from '../../utils/technical/contextRecovery.utils';

jest.mock('server-only', () => ({}));
const round = getOpeningRound(marketStart);

test('the recorder appends a live contextual assessment while leaving the opening and existing recovery forecast intact', async () => {
  const client = createClient({ url: ':memory:' });
  let at = round.startsAt - 60000;
  const now = () => at;
  const repository = createResearchRepository({ client, now });
  try {
    await repository.initialize();
    const evidence = { marketData: patternFeeds(at) };
    const { sample, observedPrices } = readOpeningPriceInputs(at, evidence);
    const technical = createNextRoundTechnical(round, sample, sample.structure, observedPrices);
    await repository.observeOpeningRound({ round, observedAt: at, technical });
    const checkpoint = createCheckpointObserver({
      read: () => ({ evidence, observedAt: at, markets: [] }),
      write: repository.recordContextCheckpoint,
      now,
      pressure: () => null,
      tape: () => null,
    });
    await checkpoint();
    at = marketStart;
    const market = createSpecifiedMarket({ now: at, roundingRuleEvidence: null });
    await repository.observeOpeningRound({
      round,
      observedAt: at,
      market,
      marketAvailableAt: at,
      preRoundOnly: true,
    });
    const opening = await repository.readOpeningRound(round);
    expect(opening.contextual).toMatchObject({ checkpoint: 'T-60', provenance: 'prospective' });
    at += 15000;
    const spotTicker = {
      sourceId: 'coinbase-btc-usd',
      instrument: 'BTC-USD',
      price: 50010,
      time: at,
      receivedAt: at,
      availableAt: at,
    };
    const tick = createWebRoundMonitoring({
      repository,
      now,
      loadMarket: null,
      recoveryArchive: null,
      loadFeeds: () => ({
        markets: [market],
        marketAvailableAt: at,
        evidence: {
          marketData: {
            ...patternFeeds(at),
            spotTicker,
            spotTickerAvailableAt: at,
            spotTrades: [spotTicker],
          },
        },
      }),
    });
    const assessment = await tick(() => {});
    expect(assessment.recoveryEstimate).toMatchObject({
      version: 'official-checkpoint-neighbours-v1',
      sampleCount: 0,
    });
    expect(assessment.contextual).toMatchObject({
      version: contextMonitorVersion,
      remainingSeconds: 885,
      direction: opening.decision.side,
      probabilityRecovery: null,
      probabilityReach: null,
      sampleCount: 0,
      stage: expect.any(String),
    });
    expect(await repository.readOpeningRound(round)).toEqual(opening);
    const { rows } = await client.execute('SELECT payload FROM recovery_observations');
    const receipt = JSON.parse(rows[0].payload);
    expect(receipt.contextFeatures).toHaveProperty('structuralRisk');
    expect(receipt.features).not.toHaveProperty('structuralRisk');
    expect((await readRecoveryReport(client, at)).latestContextual).toEqual(assessment.contextual);
    const settlement = {
      officialAvailableAt: round.expiresAt + 1,
      officialReceipt: { marketTicker: market.ticker, target: market.target },
    };
    await client.execute({
      sql: `INSERT INTO round_learning_reviews(starts_at,expires_at,prediction,outcome,issue_status,outcome_status,payload)
     VALUES(?,?,'UP','UP','issued','verified',?)`,
      args: [marketStart, round.expiresAt, JSON.stringify(settlement)],
    });
    // The synthetic review has completed both journal refreshes.
    await client.batch([
      {
        sql: 'UPDATE forecast_journal_dirty SET refresh_at=? WHERE round_key=?',
        args: [round.expiresAt + 60000, round.key],
      },
      {
        sql: 'UPDATE round_learning_dirty SET refresh_at=? WHERE round_key=?',
        args: [round.expiresAt + 60000, round.key],
      },
    ]);
    expect((await readRecoveryReport(client, round.expiresAt)).contextualCheckpoints).toEqual([]);
    expect(
      (await readRecoveryReport(client, round.expiresAt + 1)).contextualCheckpoints,
    ).toMatchObject([
      { seconds: 900, observations: 1, baseline: { scored: 0 }, contextual: { scored: 0 } },
    ]);
  } finally {
    client.close();
  }
});

const contextFeatures = {
  structuralRisk: -0.6,
  trendEfficiency: 0.2,
  shortImpulse: -1,
  breakAcceptance: -1,
};
const features = { normalizedDistance: -1, requiredMove: null };
const facts = {
  openingIssuedAt: marketStart - 60000,
  objective: 50020,
  objectiveGap: 20,
  trendStage: 'mature',
  structureState: 'weakening',
  opposing: true,
  deteriorating: true,
  material: false,
  confirmed: false,
  objectiveProgress: 0,
  boundaryChanged: false,
};
const current = {
  ...round,
  direction: 'UP',
  observedAt: marketStart + 2000,
  checkpoint: 900,
  features,
  settlement: { observedCount: 0 },
  remainingVolatility: 20,
  contextObservation: facts,
  contextFeatures,
};
const prior = Array.from({ length: 100 }, (_, index) => {
  const startsAt = marketStart - (index + 2) * 900000;
  return {
    startsAt,
    expiresAt: startsAt + 900000,
    issuedAt: startsAt + 1000,
    knownAt: startsAt + 900001,
    checkpoint: 900,
    features,
    contextFeatures,
    contextVersion: contextMonitorVersion,
    price: 50000,
    remainingVolatility: 20,
    outcome: index < 5 ? 'UP' : 'DOWN',
  };
});

test('a reversal warning needs persistent opposition, valid prior context and a supported recovery estimate', () => {
  const first = assessContextRecovery(current, prior, null);
  expect(first.status).toBe('Weakening prediction');
  expect(first.probabilityRecovery).toBeCloseTo(5.5 / 101);
  const next = { ...current, observedAt: current.observedAt + 10000 };
  expect(assessContextRecovery(next, prior, first).status).toBe('Likely reversal');
  expect(
    assessContextRecovery({ ...next, observedAt: current.observedAt + 31000 }, prior, first).status,
  ).toBe('Weakening prediction');
  const withheld = [
    { ...prior[0], knownAt: next.observedAt + 1 },
    { ...prior[0], contextVersion: 'legacy' },
    { ...prior[0], checkpoint: 30 },
    { ...prior[0], features: { ...features, requiredMove: 1 } },
  ];
  expect(assessContextRecovery(next, [...prior.slice(1), ...withheld], first)).toMatchObject({
    status: 'Weakening prediction',
    sampleCount: 99,
    probabilityRecovery: null,
  });
  expect(
    assessContextRecovery({ ...next, contextObservation: { ...facts, confirmed: true } }, [], first)
      .status,
  ).toBe('Confirmed reversal');
  expect(
    assessContextRecovery({ ...next, contextObservation: { ...facts, material: true } }, [], first)
      .status,
  ).toBe('Material structural deterioration');
  expect(
    assessContextRecovery(
      { ...next, contextObservation: { ...facts, opposing: false, correction: true } },
      [],
      first,
    ).status,
  ).toBe('Ordinary pullback');
  expect(
    assessContextRecovery({ ...next, contextObservation: { ...facts, opposing: false } }, [], first)
      .status,
  ).toBe('Temporary adverse movement');
  expect(current.direction).toBe('UP');
});

test('only later whole minutes on complete matched paths contribute to objective feasibility', () => {
  const paths = new Map(
    prior.map((row, index) => [
      row.startsAt,
      {
        expiresAt: row.expiresAt,
        price: 50000,
        scale: 20,
        pathAvailableAt: row.expiresAt,
        settledAt: row.knownAt,
        path: Array.from({ length: 15 }, (_, i) => [
          (14 - i) * 60,
          index < 25 || i === 0 ? 2 : 0.5,
          -0.25,
        ]),
      },
    ]),
  );
  expect(assessContextRecovery(current, prior, null, paths)).toMatchObject({
    probabilityReach: 0.25,
    pathCount: 100,
  });
  paths.get(prior[0].startsAt).pathAvailableAt = current.observedAt + 1;
  expect(assessContextRecovery(current, prior, null, paths)).toMatchObject({
    probabilityReach: null,
    pathCount: 99,
  });
  const late = {
    ...current,
    observedAt: round.expiresAt - 9000,
    checkpoint: 10,
    settlement: { observedCount: 51 },
    features: { normalizedDistance: 0.8, requiredMove: -1.1 },
  };
  expect(assessContextRecovery(late, prior, null, paths)).toMatchObject({
    probabilityReach: null,
    settlementSamples: 51,
    requiredRecoveryInRanges: 1.1,
    adverse: true,
  });
});
