import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { parseCandles } from '../../src/services/coinbase/coinbase.service.js';
import { signRecoveryHour } from '../../src/services/marketHistory/recoveryHistoryCache.repository.js';
import { getOpeningRound } from '../../src/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils.js';
import { classifyRoundOpening } from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/roundEvaluationEvidence.utils.js';
import {
  readRegimeMonitoring,
  readRegimeMinutes,
  replayRegimeHistory,
} from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/marketRegimeReplay.utils.js';
import {
  summarizeRecordedMonitoring,
  summarizeRecordedRegimes,
} from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/marketRegimeEvaluation.utils.js';
import {
  REGIME_TRIALS,
  REGIME_FOLD_SIZE,
} from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/marketRegimeTrials.config.js';

const usage =
  'pnpm research:evaluate-regimes --database LOCAL.sqlite [--cache COINBASE.sqlite [--reconstruct]]';
const readSnapshot = (file, read) => {
  const db = new DatabaseSync(resolve(file), { readOnly: true });
  try {
    db.exec('PRAGMA query_only=ON; BEGIN');
    return read(db);
  } finally {
    db.close();
  }
};

// Read the verified cache directly. Opening the live service would acquire
// leases, prune older pages and potentially initiate network activity.
const readBars = (db, asOf) => {
  const source = 'public/coinbase-btc-usd/minute-v1';
  const pages = db
    .prepare(
      `SELECT starts_at, received_at, available_at, digest, payload
    FROM coinbase_recovery_hours_v1 WHERE fingerprint=? AND payload IS NOT NULL
      AND checked_at<=? AND available_at<=? ORDER BY starts_at`,
    )
    .iterate(source, asOf, asOf);
  const bars = [];
  for (const hour of pages) {
    const {
      starts_at: start,
      received_at: received,
      available_at: availableAt,
      digest,
      payload,
    } = hour;
    assert.ok(
      start > 0 &&
        start % 3_600_000 === 0 &&
        received >= start + 3_600_000 &&
        availableAt >= received &&
        signRecoveryHour(source, start, received, availableAt, payload) === digest,
      'Invalid Coinbase hour receipt',
    );
    const [tuples, conflicts] = JSON.parse(payload);
    const candles = parseCandles(tuples, received);
    const times = [...candles.map((bar) => bar.time), ...conflicts];
    assert.ok(
      candles.length === tuples.length &&
        new Set(times).size === times.length &&
        times.every(
          (at) =>
            Number.isSafeInteger(at) && at % 60_000 === 0 && at >= start && at < start + 3_600_000,
        ),
      'Invalid Coinbase minute layout',
    );
    for (const { time, volume, ...bar } of candles) {
      if (volume > 0) bars.push({ ...bar, startAt: time, endAt: time + 60_000, availableAt });
    }
  }
  return bars;
};

const readOfficial = (review, round, asOf) => {
  const { officialReceipt: receipt, officialAvailableAt: at, outcome } = review;
  if (review.outcomeStatus !== 'verified' || at > asOf) return null;
  assert.ok(
    Number.isSafeInteger(at) &&
      at >= round.expiresAt &&
      receipt?.status === 'observed' &&
      receipt.expiresAt === round.expiresAt &&
      receipt.outcomeDefinition === 'kalshi-btc15m-brti-average-v1' &&
      receipt.confirmedThrough >= round.expiresAt &&
      receipt.confirmedThrough <= at &&
      ['UP', 'DOWN'].includes(outcome) &&
      receipt.result === (outcome === 'UP' ? 'yes' : 'no'),
    'Invalid verified settlement receipt',
  );
  return outcome;
};

const readOpenings = (db, asOf) => {
  const reviews = db
    .prepare(
      `SELECT starts_at,payload FROM round_learning_reviews
    WHERE issue_status='issued' AND expires_at<=? ORDER BY starts_at`,
    )
    .iterate(asOf);
  const archive = db.prepare(`SELECT o.technical,o.content_hash,o.issued_at,o.observed_at,
    d.decision,d.issued_at AS recorded FROM round_openings o JOIN round_opening_decisions d
    ON d.round_key=o.round_key WHERE o.round_key=:key
    AND NOT EXISTS (SELECT 1 FROM round_learning_dirty WHERE round_key=:key AND refresh_at<=:asOf)
    AND NOT EXISTS (SELECT 1 FROM forecast_journal_dirty WHERE round_key=:key AND refresh_at<=:asOf)`);
  const checks = db.prepare(`SELECT payload,observed_at,issued_at FROM round_monitoring_assessments
    WHERE round_key=? AND issued_at<? ORDER BY observed_at`);
  const comparisons = db
    .prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='round_opening_guard_comparisons'",
    )
    .get()
    ? db.prepare(
        'SELECT opening_hash, issued_at, comparison FROM round_opening_guard_comparisons WHERE round_key=?',
      )
    : null;
  const rows = [];
  let excluded = 0;
  for (const { starts_at: startsAt, payload } of reviews) {
    const round = getOpeningRound(startsAt);
    const saved = archive.get({ key: round.key, asOf });
    if (!saved) {
      excluded++;
      continue;
    }
    assert.equal(
      createHash('sha256').update(saved.technical).digest('hex'),
      saved.content_hash,
      'Damaged opening receipt',
    );
    const technical = JSON.parse(saved.technical);
    const decision = JSON.parse(saved.decision);
    const opening = {
      round,
      technical,
      decision,
      technicalIssuedAt: saved.issued_at,
      technicalObservedAt: saved.observed_at,
    };
    const issue = classifyRoundOpening({ opening, decisionRecordedAt: saved.recorded }, asOf);
    if (issue.status !== 'issued' || technical.series.sourceId !== 'coinbase-btc-usd') {
      excluded++;
      continue;
    }
    assert.ok(decision.probability == null, 'Unexpected opening probability contract.');
    const review = JSON.parse(payload);
    assert.ok(
      review.startsAt === round.startsAt &&
        review.expiresAt === round.expiresAt &&
        review.issuedAt === decision.issuedAt &&
        review.cutoffAt === technical.decisionAt &&
        review.prediction === issue.side,
      'Review does not match its issued call',
    );
    const outcome = readOfficial(review, round, asOf);
    const assessments = checks.all(round.key, round.expiresAt).map((item) => {
      const assessment = JSON.parse(item.payload);
      assert.ok(
        assessment.issuedAt === item.issued_at && assessment.observedAt === item.observed_at,
        'Invalid monitoring clocks',
      );
      return assessment;
    });
    const version = technical.modelVersion ?? 'unversioned';
    rows.push({
      startsAt,
      cutoff: technical.decisionAt,
      technical,
      regimeMinutes: readRegimeMinutes(comparisons?.get(round.key), opening, saved.content_hash),
      version: technical.trend.weighting ? version + '/regime' : version,
      calls: { recorded: issue.side },
      outcome,
      outcomeAt: outcome ? review.officialAvailableAt : null,
      monitoring: readRegimeMonitoring(opening, assessments, asOf),
    });
  }
  return { rows, excluded };
};

const { values } = parseArgs({
  options: {
    database: { type: 'string' },
    cache: { type: 'string' },
    reconstruct: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});
if (values.help) console.log(usage);
else {
  assert.ok(values.database && (!values.reconstruct || values.cache), usage);
  const asOf = Date.now();
  const { rows, excluded } = readSnapshot(values.database, (db) => readOpenings(db, asOf));
  const bars = values.cache ? readSnapshot(values.cache, (db) => readBars(db, asOf)) : [];
  const recorded = rows.filter((row) => row.outcome);
  console.log(
    JSON.stringify(
      {
        readAt: new Date(asOf).toISOString(),
        firstOpen: rows[0]?.startsAt ?? null,
        lastOpen: rows.at(-1)?.startsAt ?? null,
        issued: rows.length,
        excluded,
        minutes: bars.length,
        target: 'Official settlement of the locked call. Journal trade thresholds are excluded.',
        openingCalibration: {
          n: 0,
          brier: null,
          reason: 'The opening contract issues no settlement probability.',
        },
        recordedMonitoring: summarizeRecordedMonitoring(recorded),
        recordedRegimes: summarizeRecordedRegimes(recorded),
        folds: {
          minimumTraining: REGIME_FOLD_SIZE,
          testBlock: REGIME_FOLD_SIZE,
          trials: REGIME_TRIALS,
        },
        strict: replayRegimeHistory(rows, bars),
        limitations: [
          'Warnings and risk calibration concern recorded calls. An adverse settlement after an early sale warning does not establish a fill or profit.',
          'Warning coverage requires valid readings no more than one minute apart. Unobserved losses are censored. The recent breakdown uses the last 96 resolved pairs per version.',
          'Strict replay prefers original pre-open minute samples. Cache fallback uses the full contiguous history, so initialization can differ.',
          'Older versions can lack the unused chart projection at the open. Such projections are approximations.',
          ...(values.reconstruct
            ? [
                'Reconstructed closes are retrospective. Cache receipts may postdate the decision. Only minutes through the matching recorded anchor are used.',
              ]
            : []),
        ],
        ...(values.reconstruct && {
          exploratory: replayRegimeHistory(rows, bars, { reconstructed: true }),
        }),
      },
      null,
      2,
    ),
  );
}
