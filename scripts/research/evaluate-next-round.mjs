import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import {
  getOpeningRound,
  openingRoundDurationMs,
} from '../../src/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils.js';
import {
  getNextRoundLookbackMs,
  selectNextRoundCandidate,
} from '../../src/features/Forecasting/features/RoundForecast/utils/nextRoundCandidate.utils.js';
import {
  isNextRoundCutoff,
  matchesOpeningGuardIncumbent,
} from '../../src/features/Forecasting/features/RoundForecast/utils/nextRoundTrend.utils.js';
import { regimeCandleCount } from '../../src/features/Forecasting/features/TechnicalForecast/utils/structureRegimes.utils.js';
import {
  DOWN_CONTINUATION_VERSION,
  isRecordedSupportVersion,
} from '../../src/features/Forecasting/features/RoundForecast/utils/openingModel.config.js';
import { isDownContinuationComparison } from '../../src/features/Forecasting/features/RoundForecast/utils/downContinuationComparison.utils.js';
import { evaluateDownContinuationCohorts } from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/downContinuationEvaluation.utils.js';
import { classifyRoundOpening } from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/roundEvaluationEvidence.utils.js';
import {
  evaluateNextRoundComparisons,
  replayArchivedDirection,
} from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/nextRoundComparisonEvaluation.utils.js';
import {
  evaluateOpeningGuards,
  guardVariants,
  replayOpeningGuards,
} from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/openingGuardEvaluation.utils.js';

const cohorts = {
  diagnostic: ['2026-12-02T07:45:00Z', '2026-12-04T17:00:00Z'],
  forward: ['2026-12-05T00:00:00Z', '2026-12-06T00:00:00Z'],
};
// December 5 in Chicago supplied the hypothesis. Start with the next local day's open.
const downContinuationStart = Date.UTC(2026, 11, 6, 6);
const diagnosticManifest = {
  expectedIssuedCalls: 56,
  expectedIssuedManifestSha256: '763551864ea4b050546904e55c96113ac81ebdb3c58cbbfa45a4db2eea5263d2',
};
const usage = [
  'pnpm research:evaluate-next-round diagnostic --database LOCAL.sqlite [--weak-evidence] [--details]',
  'pnpm research:evaluate-next-round forward --database LOCAL.sqlite [--weak-evidence] [--details]',
  'pnpm research:evaluate-next-round down-continuation --database LOCAL.sqlite [--details] [--start UTC --end UTC]',
  'For an exploratory post-diagnosis window, supply both --start and --end UTC quarter-hours (end exclusive).',
].join('\n');
const dateAt = (stamp) => {
  const at = Date.parse(stamp);
  assert.ok(
    stamp.endsWith('Z') && Number.isSafeInteger(at) && at > 0 && at % openingRoundDurationMs === 0,
    usage,
  );
  return at;
};
const hasSide = (side) => side === 'UP' || side === 'DOWN';
const hasSource = (sourceId) => sourceId === 'coinbase-btc-usd';
const readPair = (item, round, opening) => {
  if (!item) return null;
  const pair = JSON.parse(item.comparison);
  const { candidate, incumbent } = pair;
  const cutoff = opening.technical.decisionAt;
  assert.ok(
    item.opening_hash === opening.hash &&
      pair.schemaVersion === 'next-round-comparison-v1' &&
      pair.roundKey === round.key &&
      pair.decisionAt === cutoff &&
      pair.zoneDominancePoints === 18 &&
      item.issued_at >= opening.decision.issuedAt &&
      isNextRoundCutoff(round, item.issued_at) &&
      hasSide(incumbent?.side) &&
      hasSide(candidate?.side) &&
      typeof incumbent.rule === 'string' &&
      typeof candidate.rule === 'string' &&
      candidate.decisionAt === cutoff &&
      candidate.lookbackMs === getNextRoundLookbackMs(round, cutoff) &&
      Number.isInteger(candidate.usableCandleCount) &&
      candidate.usableCandleCount >= 0 &&
      (candidate.usableCandleCount === 0 ||
        (candidate.lastCandleEndAt === round.startsAt - openingRoundDurationMs &&
          Number.isSafeInteger(candidate.candlesAvailableAt) &&
          candidate.lastCandleEndAt <= candidate.candlesAvailableAt &&
          candidate.candlesAvailableAt <= cutoff)) &&
      (candidate.usableCandleCount >= regimeCandleCount || candidate.longerTrend === 'uncertain') &&
      hasSource(incumbent.sourceId) &&
      hasSource(candidate.sourceId) &&
      ['uncertain', 'neutral', 'bullish', 'bearish'].includes(candidate.outlook) &&
      ['uncertain', 'neutral', 'bullish', 'bearish'].includes(candidate.longerTrend) &&
      (candidate.shortTermDirection === null || hasSide(candidate.shortTermDirection)),
    `Invalid pre-open comparison for ${round.key}`,
  );
  const selected = selectNextRoundCandidate({
    ...candidate,
    observedFallback: {
      side: candidate.observedFallback?.side,
      method: candidate.observedFallback?.rule,
    },
  });
  assert.deepEqual(
    selected,
    { side: candidate.side, rule: candidate.rule },
    'Candidate side differs from its saved evidence',
  );
  return pair;
};

const readGuardComparison = (item, round, opening) => {
  if (!item) return null;
  const comparison = JSON.parse(item.comparison);
  assert.ok(
    item.opening_hash === opening.hash &&
      item.issued_at >= opening.decision.issuedAt &&
      isNextRoundCutoff(round, item.issued_at) &&
      matchesOpeningGuardIncumbent(comparison, opening.technical) &&
      (isRecordedSupportVersion(opening.technical.modelVersion)
        ? comparison.observedSupport
        : comparison.incumbent
      ).rule === opening.decision.reason &&
      guardVariants.every((name) => {
        const selection = comparison[name];
        return (
          hasSide(selection?.side) &&
          hasSource(selection.sourceId) &&
          typeof selection.rule === 'string'
        );
      }),
    `Invalid pre-open opening guard comparison for ${round.key}`,
  );
  return comparison;
};

const readDownContinuation = (item, round, opening) => {
  const receipt = readGuardComparison(item, round, opening);
  if (!receipt) return null;
  const { live, downContinuation } = receipt;
  const supportIsLive = isRecordedSupportVersion(opening.technical.modelVersion);
  const liveMidpointOnly =
    receipt.liveMidpointOnly ?? (supportIsLive ? null : receipt.midpointOnly);
  if (Object.hasOwn(receipt, 'downContinuation')) {
    assert.ok(
      opening.decision.modelVersion === opening.technical.modelVersion &&
        live?.rule === opening.decision.reason &&
        (!opening.technical.readiness ||
          downContinuation?.modelVersion === DOWN_CONTINUATION_VERSION) &&
        isDownContinuationComparison(receipt, opening.technical),
      `Invalid pre-open DOWN continuation comparison for ${round.key}`,
    );
  }
  assert.ok(
    !liveMidpointOnly ||
      (hasSide(liveMidpointOnly.side) &&
        hasSource(liveMidpointOnly.sourceId) &&
        typeof liveMidpointOnly.rule === 'string' &&
        liveMidpointOnly.rule.length > 0 &&
        (!receipt.liveMidpointOnly ||
          liveMidpointOnly.liveModelVersion === opening.technical.modelVersion)),
    `Invalid midpoint comparison for ${round.key}`,
  );
  return { issuedAt: item.issued_at, live, downContinuation, liveMidpointOnly };
};

const readCallTiming = (round, technical) => {
  if (!technical.readiness) return null;
  const { firstCheckedAt, lastReason } = technical.readiness;
  assert.ok(
    isNextRoundCutoff(round, firstCheckedAt) &&
      firstCheckedAt <= technical.decisionAt &&
      (lastReason === null || (typeof lastReason === 'string' && lastReason.length > 0)),
    `Invalid pre-open check for ${round.key}`,
  );
  return { firstCheckedAt, lastReason, waitMs: technical.decisionAt - firstCheckedAt };
};

const hasTable = (db, table) =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);

const readDeadlineMisses = (db, rows, startAt, endAt, asOf) => {
  const gaps = hasTable(db, 'round_opening_gaps')
    ? db.prepare('SELECT recorded_at FROM round_opening_gaps WHERE round_key=? AND recorded_at<=?')
    : null;
  const checks = hasTable(db, 'round_opening_checks')
    ? db.prepare(`SELECT first_checked_at,last_checked_at,reason FROM round_opening_checks
      WHERE round_key=? AND (last_checked_at IS NULL OR last_checked_at<=?)`)
    : null;
  const issued = new Set(rows.map((row) => row.startsAt));
  const misses = [];
  for (let at = startAt; at < endAt && at <= asOf; at += openingRoundDurationMs) {
    if (issued.has(at)) continue;
    const { key } = getOpeningRound(at);
    const gap = gaps?.get(key, asOf);
    const check = checks?.get(key, asOf);
    // A missing archive row alone cannot tell us that the recorder ran.
    if (!gap && !check?.last_checked_at) continue;
    misses.push({
      startsAt: at,
      recordedAt: gap?.recorded_at ?? null,
      instrumented: Boolean(check),
      firstCheckedAt: check?.first_checked_at ?? null,
      lastCheckedAt: check?.last_checked_at ?? null,
      reason: check?.reason ?? 'unknown',
    });
  }
  return misses;
};

const readArchive = (db, startAt, endAt, asOf, table, readComparison) => {
  const calls = db.prepare(`SELECT o.technical,o.content_hash,o.observed_at,o.issued_at,
       d.issued_at AS decision_issued_at,d.decision
     FROM round_openings o JOIN round_opening_decisions d ON d.round_key=o.round_key
     WHERE o.round_key=? AND d.issued_at<=?`);
  const journal = db.prepare(`SELECT j.prediction,
       CASE WHEN j.expires_at<=:asOf THEN j.outcome END AS outcome,j.issued_at,
       p.high_yes_micros,p.low_yes_micros,p.complete,p.through_at
     FROM forecast_journal j LEFT JOIN forecast_journal_prices p
       ON p.starts_at=j.starts_at AND p.expires_at=j.expires_at AND p.ticker=j.ticker
       AND p.through_at>j.starts_at AND p.through_at<=j.expires_at AND p.through_at<=:asOf
       AND (p.complete=0 OR p.through_at=j.expires_at)
     WHERE j.starts_at=:startsAt AND j.expires_at=:expiresAt AND NOT EXISTS (
       SELECT 1 FROM forecast_journal_dirty q WHERE q.round_key=:roundKey AND q.refresh_at<=:asOf)`);
  const comparisons = hasTable(db, table)
    ? db.prepare(
        `SELECT opening_hash,issued_at,comparison FROM ${table} WHERE round_key=? AND issued_at<=?`,
      )
    : null;
  const rows = [];
  const excluded = {};
  let opened = 0;
  let openedWithCall = 0;
  const issuedManifest = createHash('sha256');
  for (let at = startAt; at < endAt; at += openingRoundDurationMs) {
    const round = getOpeningRound(at);
    if (at <= asOf) opened++;
    const saved = calls.get(round.key, asOf);
    if (!saved) continue;
    assert.equal(
      createHash('sha256').update(saved.technical).digest('hex'),
      saved.content_hash,
      `Damaged technical evidence for ${round.key}`,
    );
    const opening = {
      round,
      hash: saved.content_hash,
      technical: JSON.parse(saved.technical),
      technicalIssuedAt: saved.issued_at,
      technicalObservedAt: saved.observed_at,
      decision: JSON.parse(saved.decision),
    };
    const issue = classifyRoundOpening(
      { opening, decisionRecordedAt: saved.decision_issued_at },
      asOf,
    );
    if (issue.status !== 'issued') {
      excluded[issue.status] = (excluded[issue.status] ?? 0) + 1;
      continue;
    }
    if (at <= asOf) openedWithCall++;
    issuedManifest.update(`${round.key}\t${opening.hash}\n`);
    const label = journal.get({
      startsAt: at,
      expiresAt: round.expiresAt,
      roundKey: round.key,
      asOf,
    });
    if (label) {
      assert.equal(label.prediction, issue.side, 'Journal side does not match the saved decision');
      assert.equal(label.issued_at, opening.decision.issuedAt, 'Journal issue time mismatch');
      assert.ok(label.outcome === null || hasSide(label.outcome), 'Invalid journal outcome');
    }
    const { technical } = opening;
    const frame = technical.chart.timeframes.find((item) => item.intervalSeconds === 900);
    const comparisonRow = comparisons?.get(round.key, asOf);
    rows.push({
      startsAt: at,
      decisionAt: technical.decisionAt,
      issuedAt: opening.decision.issuedAt,
      recordedSide: issue.side,
      rule: opening.decision.reason,
      lookbackMs: technical.chart.lookbackMs,
      usableCandleCount: frame?.consecutiveBars ?? null,
      outcome: label?.outcome ?? null,
      prices:
        label?.through_at != null
          ? {
              high_yes_micros: label.high_yes_micros,
              low_yes_micros: label.low_yes_micros,
              complete: label.complete,
              throughAt: label.through_at,
            }
          : null,
      ...readComparison(comparisonRow, round, opening),
    });
  }
  return {
    rows,
    excluded,
    opened,
    openedWithoutIssuedCall: opened - openedWithCall,
    issuedManifestSha256: issuedManifest.digest('hex'),
  };
};

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    database: { type: 'string' },
    details: { type: 'boolean' },
    'weak-evidence': { type: 'boolean' },
    help: { type: 'boolean' },
    start: { type: 'string' },
    end: { type: 'string' },
  },
});
if (values.help) console.log(usage);
else {
  const [mode] = positionals;
  const downContinuation = mode === 'down-continuation';
  assert.ok(
    positionals.length === 1 &&
      (downContinuation || Object.hasOwn(cohorts, mode)) &&
      values.database,
    usage,
  );
  assert.ok((values.start === undefined) === (values.end === undefined), usage);
  assert.ok(mode !== 'diagnostic' || values.start === undefined, usage);
  assert.ok(!downContinuation || !values['weak-evidence'], usage);
  const asOf = Date.now();
  let startAt, endAt;
  if (downContinuation) {
    startAt = values.start === undefined ? downContinuationStart : dateAt(values.start);
    endAt =
      values.end === undefined
        ? Math.max(startAt, getOpeningRound(asOf).expiresAt)
        : dateAt(values.end);
    assert.ok(
      startAt >= downContinuationStart && (values.end === undefined || endAt > startAt),
      usage,
    );
  } else {
    startAt = dateAt(values.start ?? cohorts[mode][0]);
    endAt = dateAt(values.end ?? cohorts[mode][1]);
    assert.ok(
      startAt < endAt && (mode === 'diagnostic' || startAt >= dateAt(cohorts.diagnostic[1])),
      usage,
    );
  }
  const db = new DatabaseSync(resolve(values.database), { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON');
    db.exec('BEGIN');
    const diagnostic = mode === 'diagnostic';
    const weakEvidence = values['weak-evidence'];
    const earlyStart = dateAt('2026-12-04T18:00:00Z');
    const allowReplay = diagnostic || endAt <= earlyStart;
    const table =
      weakEvidence || downContinuation
        ? 'round_opening_guard_comparisons'
        : 'round_opening_comparisons';
    const { rows, ...schedule } = readArchive(
      db,
      startAt,
      endAt,
      asOf,
      table,
      (row, round, opening) => {
        const { technical } = opening;
        if (downContinuation)
          return {
            liveModelVersion:
              technical.modelVersion ?? opening.decision.modelVersion ?? 'unversioned',
            closed: round.expiresAt <= asOf,
            readiness: readCallTiming(round, technical),
            comparison: readDownContinuation(row, round, opening),
          };
        if (weakEvidence)
          return {
            guardComparison: readGuardComparison(row, round, opening),
            ...(allowReplay && { guardReplay: replayOpeningGuards(technical) }),
          };
        return {
          comparison: readPair(row, round, opening),
          ...(diagnostic && { archivedDirection: replayArchivedDirection(technical) }),
        };
      },
    );
    const misses = downContinuation ? readDeadlineMisses(db, rows, startAt, endAt, asOf) : null;
    const matchesAudit =
      schedule.issuedManifestSha256 === diagnosticManifest.expectedIssuedManifestSha256;
    const registeredForward =
      startAt === dateAt(cohorts.forward[0]) && endAt === dateAt(cohorts.forward[1]);
    const earlyForward =
      weakEvidence && startAt === earlyStart && endAt === dateAt(cohorts.forward[0]);
    const cohort = downContinuation
      ? 'prospective-down-continuation'
      : diagnostic
        ? matchesAudit
          ? 'diagnostic'
          : 'diagnostic-window-mismatch'
        : registeredForward
          ? 'registered-forward'
          : earlyForward
            ? 'registered-early-forward'
            : 'exploratory';
    console.log(
      JSON.stringify(
        {
          cohort,
          ...(diagnostic && diagnosticManifest),
          start: new Date(startAt).toISOString(),
          endExclusive: new Date(endAt).toISOString(),
          readAt: new Date(asOf).toISOString(),
          scheduled: (endAt - startAt) / openingRoundDurationMs,
          ...schedule,
          ...(downContinuation
            ? {
                ...evaluateDownContinuationCohorts(rows, misses),
                unaccountedOpenings: schedule.openedWithoutIssuedCall - misses.length,
                ...(values.details && { misses }),
              }
            : weakEvidence
              ? evaluateOpeningGuards(rows, { allowReplay })
              : evaluateNextRoundComparisons(rows, { diagnostic })),
          ...(values.details && { rows }),
        },
        null,
        2,
      ),
    );
  } finally {
    db.close();
  }
}
