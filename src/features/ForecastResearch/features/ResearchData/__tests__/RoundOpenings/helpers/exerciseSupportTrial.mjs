import assert from 'node:assert/strict';
import { createClient } from '@libsql/client/node';
import { getSupportTrialWindow } from '@/features/ForecastResearch/features/DirectionalLearning/utils/supportTrial.utils';
import {
  DOWN_CONTINUATION_VERSION,
  INCUMBENT_OPENING_VERSION,
  SUPPORT_OPENING_VERSION,
} from '@/features/Forecasting/features/RoundForecast/utils/openingModel.config';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import { patternFeeds } from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  createOpeningRoundObserver,
  readOpeningPriceInputs,
} from '@/services/research/openingRound/openingRoundObserver.service';
import {
  advanceCandidateLearning,
  readCandidateLearning,
  rollbackOpeningModel,
} from '@/services/research/roundLearning/candidateLearning.repository';
import { createResearchRepository } from '@/services/research/research.repository';
import { getResearchWriteTransaction } from '@/services/research/research.connection';

export const exerciseSupportTrial = async (url) => {
  const client = createClient({ url });
  const window = getSupportTrialWindow(1);
  let now = window.startAt;
  const repository = createResearchRepository({ client, now: () => now });
  const issue = async (open) => {
    now = open - 60_000;
    const evidence = { marketData: patternFeeds(now) };
    return createOpeningRoundObserver(repository).predictNext(
      now,
      () => readOpeningPriceInputs(now, evidence),
      evidence,
    );
  };
  try {
    // Exercise the original opening writer and the immutable optional comparison table.
    const issued = await issue(window.startAt);
    assert.equal(issued.technical.modelVersion, INCUMBENT_OPENING_VERSION);
    const {
      rows: [first],
    } = await client.execute('SELECT * FROM round_opening_guard_comparisons');
    const firstPair = JSON.parse(first.comparison);
    assert.equal(firstPair.observedSupport.modelVersion, SUPPORT_OPENING_VERSION);
    const write = await getResearchWriteTransaction(client);
    try {
      // A prior mixed-source model's transition cannot activate the Coinbase correction.
      await write.execute({
        sql: 'INSERT INTO opening_model_history(version,action,recorded_at,effective_open,reason) VALUES(?,?,?,?,?)',
        args: ['observed-support-up-v1', 'promoted', now - 1, now - 1, 'Archived trial fixture'],
      });
      assert.equal(
        (await readCandidateLearning(write, now)).activeVersion,
        INCUMBENT_OPENING_VERSION,
      );
      // The other 383 records model a completed, verified review projection.
      // Only this disposable fixture supplies outcomes or constructs historical pairs.
      for (let i = 0; i < 384; i++) {
        const round = getOpeningRound(window.startAt + i * openingRoundDurationMs);
        const cutoff = round.startsAt - 60_000;
        const live = i === 0 ? issued.decision.side : i % 2 ? 'DOWN' : 'UP';
        const rule = i === 0 ? issued.decision.reason : 'primary_path_trend';
        const candidate = i === 0 ? firstPair.observedSupport.side : i % 8 === 0 ? 'DOWN' : live;
        if (i) {
          const pair = {
            schemaVersion: 'opening-guards-v1',
            roundKey: round.key,
            decisionAt: cutoff,
            incumbent: { side: live, rule, sourceId: 'coinbase-btc-usd' },
            observedSupport: {
              side: candidate,
              rule: 'observed_price_trend',
              sourceId: 'coinbase-btc-usd',
              modelVersion: SUPPORT_OPENING_VERSION,
            },
          };
          await write.batch([
            {
              sql: 'INSERT INTO round_openings VALUES(?,?,?,?,?)',
              args: [round.key, cutoff, cutoff, 'fixture', '{}'],
            },
            {
              sql: 'INSERT INTO round_opening_decisions VALUES(?,?,?)',
              args: [round.key, cutoff, '{}'],
            },
            {
              sql: 'INSERT INTO round_opening_guard_comparisons VALUES(?,?,?,?)',
              args: [round.key, 'fixture', cutoff, JSON.stringify(pair)],
            },
          ]);
        }
        const payload = {
          modelVersion: INCUMBENT_OPENING_VERSION,
          rule,
          issuedAt: cutoff,
          cutoffAt: cutoff,
          officialAvailableAt: round.expiresAt,
        };
        await write.execute({
          sql: "INSERT INTO round_learning_reviews(starts_at,expires_at,prediction,outcome,issue_status,outcome_status,payload) VALUES(?,?,?,?,'issued','verified',?)",
          args: [round.startsAt, round.expiresAt, live, candidate, JSON.stringify(payload)],
        });
      }
      await write.execute('DELETE FROM forecast_journal_dirty');
      await write.execute('DELETE FROM round_learning_dirty');
      now = window.evaluateAt;
      // Reject a late pair, a mismatched hash, a stale review and an unresolved label.
      await write.execute({
        sql: 'UPDATE round_opening_guard_comparisons SET issued_at=? WHERE round_key=?',
        args: [window.startAt, first.round_key],
      });
      const second = getOpeningRound(window.startAt + openingRoundDurationMs);
      await write.execute({
        sql: "UPDATE round_opening_guard_comparisons SET opening_hash='wrong' WHERE round_key=?",
        args: [second.key],
      });
      const third = getOpeningRound(second.expiresAt);
      await write.execute({
        sql: 'INSERT INTO forecast_journal_dirty VALUES(?,0)',
        args: [third.key],
      });
      const fourth = getOpeningRound(third.expiresAt);
      await write.execute({
        sql: "UPDATE round_learning_reviews SET outcome_status='conflicting' WHERE starts_at=?",
        args: [fourth.startsAt],
      });
      assert.partialDeepStrictEqual(await readCandidateLearning(write, now), {
        decision: 'inconclusive',
        missedLive: 1,
        missedCandidate: 3,
        unresolved: 2,
        official: { scored: 380 },
      });
      await write.execute({
        sql: 'UPDATE round_opening_guard_comparisons SET issued_at=? WHERE round_key=?',
        args: [first.issued_at, first.round_key],
      });
      await write.execute({
        sql: "UPDATE round_opening_guard_comparisons SET opening_hash='fixture' WHERE round_key=?",
        args: [second.key],
      });
      await write.execute('DELETE FROM forecast_journal_dirty');
      await write.execute({
        sql: "UPDATE round_learning_reviews SET outcome_status='verified' WHERE starts_at=?",
        args: [fourth.startsAt],
      });
      await write.execute('DELETE FROM round_learning_dirty');
      await advanceCandidateLearning(write, now - 1, () => now - 1);
      assert.equal((await readCandidateLearning(write, now)).history.length, 0);
      const originalCutoff = now;
      now += 14 * 60_000 + 1000;
      await advanceCandidateLearning(write, originalCutoff, () => now);
      await advanceCandidateLearning(write, originalCutoff, () => now);
      await write.commit();
    } finally {
      write.close();
    }
    const promoted = await readCandidateLearning(client, now);
    assert.equal(promoted.history.length, 1);
    assert.equal(promoted.history[0].effectiveOpen, window.evaluateAt + 2 * openingRoundDurationMs);
    assert.equal(promoted.official.scored, 384);
    assert.equal(promoted.decision, 'promoted');
    const live = await issue(promoted.history[0].effectiveOpen);
    assert.equal(live.technical.modelVersion, SUPPORT_OPENING_VERSION);
    assert.equal(live.decision.modelVersion, SUPPORT_OPENING_VERSION);
    const promotedPair = JSON.parse(
      (
        await client.execute({
          sql: 'SELECT comparison FROM round_opening_guard_comparisons WHERE round_key=?',
          args: [live.round.key],
        })
      ).rows[0].comparison,
    );
    assert.partialDeepStrictEqual(promotedPair, {
      live: { side: live.decision.side, modelVersion: SUPPORT_OPENING_VERSION },
      liveMidpointOnly: { liveModelVersion: SUPPORT_OPENING_VERSION },
      downContinuation: {
        side: live.decision.side,
        liveModelVersion: SUPPORT_OPENING_VERSION,
        modelVersion: DOWN_CONTINUATION_VERSION,
        confirmation: { accepted: null, reason: 'not_down_continuation' },
      },
    });
    now = live.round.startsAt + 60_000;
    const rollback = await getResearchWriteTransaction(client);
    let restored;
    try {
      restored = await rollbackOpeningModel(rollback, now, 'Fixture rollback');
      assert.equal(await rollbackOpeningModel(rollback, now, 'Retry'), null);
      await advanceCandidateLearning(rollback, now, () => now);
      await rollback.commit();
    } finally {
      rollback.close();
    }
    const incumbent = await issue(restored.effectiveOpen);
    assert.equal(incumbent.decision.modelVersion, INCUMBENT_OPENING_VERSION);
    assert.deepEqual((await repository.readOpeningRound(live.round)).decision, live.decision);
    assert.equal((await readCandidateLearning(client, now)).history.length, 2);
  } finally {
    client.close();
  }
};
