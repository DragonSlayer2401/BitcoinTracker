/** @jest-environment node */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import {
  coinbaseFeeds,
  observe,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import { createNextRoundComparison } from '@/features/Forecasting/features/RoundForecast/utils/nextRoundCandidate.utils';
import {
  createOpeningGuardComparison,
  createNextRoundDecision,
  createNextRoundTechnical,
} from '@/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  evaluateNextRoundComparisons,
  replayArchivedDirection,
} from '../../utils/nextRoundComparisonEvaluation.utils';

it('scores flips, settlement and 85-cent counterfactuals on their respective paired denominators', () => {
  const row = (incumbent, candidate, outcome, high, low, complete, usableCandleCount = 7) => ({
    recordedSide: 'UP',
    outcome,
    prices: { high_yes_micros: high, low_yes_micros: low, complete },
    comparison: {
      incumbent: { side: incumbent },
      candidate: { side: candidate, usableCandleCount },
    },
  });
  const report = evaluateNextRoundComparisons([
    row('UP', 'DOWN', 'DOWN', 849999, 400000, 1),
    row('DOWN', 'UP', 'DOWN', 850000, 500000, 1),
    row('UP', 'DOWN', 'UP', 700000, 150001, 0, 3),
    row('DOWN', 'DOWN', null, 600000, 150000, 0),
    { recordedSide: 'DOWN', outcome: 'UP', comparison: null },
  ]);
  expect(report.coverage).toMatchObject({
    issuedCalls: 5,
    fullInputPairs: 4,
    missingPairs: 1,
    warmedPairs: 3,
    coldStartPairs: 1,
  });
  expect(report.fullCandidate).toMatchObject({
    rounds: 4,
    changed: 3,
    official: {
      paired: { rounds: 3, corrected: 1, spoiled: 2 },
      byMethod: { alwaysUp: { correct: 1 }, alwaysDown: { correct: 2 } },
    },
    journal85c: {
      paired: { rounds: 3, pending: 1, corrected: 1, spoiled: 0 },
      allMethodsKnown: { rounds: 2 },
    },
  });
  expect(report.warmedCandidate.official.paired).toMatchObject({
    rounds: 2,
    corrected: 1,
    spoiled: 1,
  });
  expect(report.recordedCalls.rounds).toBe(5);
});

it('keeps an unavailable observed fallback out of the old-input rule-only comparison', () => {
  const technical = {
    chart: {
      roundHorizon: { horizonSeconds: 900, status: 'issued', outlook: 'bearish' },
      timeframes: [{ intervalSeconds: 900, consecutiveBars: 3 }],
    },
    trend: { method: 'primary_path_trend', side: 'UP' },
  };
  expect(replayArchivedDirection(technical)).toEqual({
    side: 'DOWN',
    rule: 'directional_round_outlook',
  });
  technical.chart.roundHorizon.outlook = 'neutral';
  expect(replayArchivedDirection(technical)).toBeNull();
  technical.trend = { method: 'observed_price_trend', side: 'UP' };
  expect(replayArchivedDirection(technical)).toEqual({ side: 'UP', rule: 'observed_price_trend' });
  const empty = evaluateNextRoundComparisons([]);
  expect(empty.fullCandidate).toMatchObject({
    rounds: 0,
    changed: null,
    changedRate: null,
    official: { paired: { rounds: 0, corrected: null, spoiled: null } },
  });
});

it('reads a matching pre-open shadow pair and journal prices from an isolated archive without writing', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'evaluate-next-round-'));
  const file = join(directory, 'archive.sqlite');
  const clock = join(directory, 'clock.cjs');
  const round = getOpeningRound(Date.parse('2026-12-05T00:00:00Z'));
  const cutoff = round.startsAt - 60000;
  const marketData = coinbaseFeeds(cutoff);
  const { sample, structure } = observe(marketData, cutoff);
  const technical = createNextRoundTechnical(round, sample, structure, null);
  const decision = createNextRoundDecision(round, technical, cutoff + 250);
  const pair = createNextRoundComparison(round, cutoff, { marketData });
  const guards = createOpeningGuardComparison(round, sample, structure, null);
  const payload = JSON.stringify(technical);
  const hash = createHash('sha256').update(payload).digest('hex');
  try {
    const db = new DatabaseSync(file);
    try {
      db.exec(`
        CREATE TABLE round_openings(round_key TEXT,technical TEXT,content_hash TEXT,observed_at INTEGER,issued_at INTEGER);
        CREATE TABLE round_opening_decisions(round_key TEXT,issued_at INTEGER,decision TEXT);
        CREATE TABLE round_opening_comparisons(round_key TEXT,opening_hash TEXT,issued_at INTEGER,comparison TEXT);
        CREATE TABLE round_opening_guard_comparisons(round_key TEXT,opening_hash TEXT,issued_at INTEGER,comparison TEXT);
        CREATE TABLE forecast_journal(starts_at INTEGER,expires_at INTEGER,ticker TEXT,prediction TEXT,outcome TEXT,issued_at INTEGER);
        CREATE TABLE forecast_journal_prices(starts_at INTEGER,expires_at INTEGER,ticker TEXT,through_at INTEGER,high_yes_micros INTEGER,low_yes_micros INTEGER,complete INTEGER);
        CREATE TABLE forecast_journal_dirty(round_key TEXT,refresh_at INTEGER);
      `);
      db.prepare('INSERT INTO round_openings VALUES(?,?,?,?,?)').run(
        round.key,
        payload,
        hash,
        cutoff,
        decision.issuedAt,
      );
      db.prepare('INSERT INTO round_opening_decisions VALUES(?,?,?)').run(
        round.key,
        decision.issuedAt,
        JSON.stringify(decision),
      );
      db.prepare('INSERT INTO round_opening_comparisons VALUES(?,?,?,?)').run(
        round.key,
        hash,
        cutoff + 500,
        JSON.stringify(pair),
      );
      db.prepare('INSERT INTO round_opening_guard_comparisons VALUES(?,?,?,?)').run(
        round.key,
        hash,
        cutoff + 600,
        JSON.stringify(guards),
      );
      db.prepare('INSERT INTO forecast_journal VALUES(?,?,?,?,?,?)').run(
        round.startsAt,
        round.expiresAt,
        'KXBTC15M-TEST',
        decision.side,
        'DOWN',
        decision.issuedAt,
      );
      db.prepare('INSERT INTO forecast_journal_prices VALUES(?,?,?,?,?,?,?)').run(
        round.startsAt,
        round.expiresAt,
        'KXBTC15M-TEST',
        round.startsAt + 120_000,
        850000,
        150000,
        0,
      );
    } finally {
      db.close();
    }
    const setReadTime = (at) => writeFile(clock, `Date.now = () => ${at};\n`);
    await setReadTime(round.expiresAt + 1000);
    const before = await readFile(file);
    const run = (cohort = 'forward', ...flags) =>
      promisify(execFile)(
        process.execPath,
        [
          '--require',
          clock,
          '--import',
          'tsx',
          'scripts/research/evaluate-next-round.mjs',
          cohort,
          '--database',
          file,
          ...flags,
        ],
        { env: { ...process.env, TSX_TSCONFIG_PATH: resolve('jsconfig.json') } },
      );
    const report = JSON.parse((await run()).stdout);
    expect(report).toMatchObject({
      cohort: 'registered-forward',
      scheduled: 96,
      coverage: { issuedCalls: 1, fullInputPairs: 1 },
      fullCandidate: {
        official: {
          paired: { rounds: 1 },
          byMethod: { alwaysUp: { correct: 0 }, alwaysDown: { correct: 1 } },
        },
        journal85c: {
          allMethodsKnown: {
            rounds: 1,
            byMethod: { alwaysUp: { correct: 1 }, alwaysDown: { correct: 1 } },
          },
        },
      },
    });
    const partial = JSON.parse((await run('diagnostic')).stdout);
    const ablation = JSON.parse((await run('forward', '--weak-evidence')).stdout);
    expect(ablation).toMatchObject({
      cohort: 'registered-forward',
      scheduled: 96,
      coverage: { preOpenGuardComparisons: 1, commonRounds: 1 },
      official: { scored: 1 },
      journal85c: { scored: 1 },
    });
    expect(partial).toMatchObject({
      cohort: 'diagnostic-window-mismatch',
      expectedIssuedCalls: 56,
      expectedIssuedManifestSha256:
        '763551864ea4b050546904e55c96113ac81ebdb3c58cbbfa45a4db2eea5263d2',
      coverage: { issuedCalls: 0 },
    });
    expect(partial.issuedManifestSha256).not.toBe(partial.expectedIssuedManifestSha256);

    // The same archive can contain rows whose clocks are later than this read.
    await setReadTime(cutoff - 1);
    const beforeIssue = JSON.parse((await run('forward', '--weak-evidence')).stdout);
    expect(beforeIssue).toMatchObject({
      coverage: { issued: 0, commonRounds: 0 },
      official: { scored: 0 },
      journal85c: { scored: 0 },
    });
    await setReadTime(round.startsAt + 60_000);
    const beforeTrades = JSON.parse((await run('forward', '--weak-evidence')).stdout);
    expect(beforeTrades).toMatchObject({
      coverage: { commonRounds: 1 },
      official: { scored: 0, pending: 1 },
      journal85c: { scored: 0, pending: 1 },
    });
    await setReadTime(round.startsAt + 120_000);
    const afterTrades = JSON.parse((await run('forward', '--weak-evidence')).stdout);
    expect(afterTrades).toMatchObject({
      official: { scored: 0, pending: 1 },
      journal85c: { scored: 1, pending: 0 },
    });
    expect(await readFile(file)).toEqual(before);
    const damaged = new DatabaseSync(file);
    try {
      damaged.prepare('UPDATE round_opening_comparisons SET issued_at=?').run(round.startsAt);
      damaged.prepare('UPDATE round_opening_guard_comparisons SET comparison=?').run(
        JSON.stringify({
          ...guards,
          incumbent: {
            ...guards.incumbent,
            projectedOpen: (guards.incumbent.projectedOpen ?? 0) + 1,
          },
        }),
      );
    } finally {
      damaged.close();
    }
    await expect(run()).rejects.toThrow(/Invalid pre-open comparison/);
    await expect(run('forward', '--weak-evidence')).rejects.toThrow(
      /Invalid pre-open opening guard comparison/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 20_000);
