import { summarizePairedVerdicts } from './nextRoundComparisonEvaluation.utils';
import { REGIME_TRIALS, REGIME_ABLATIONS, REGIME_FOLD_SIZE } from './marketRegimeTrials.config';

const fraction = (count, n) => (n ? count / n : null);
const mean = (values) =>
  fraction(
    values.reduce((sum, value) => sum + value, 0),
    values.length,
  );
const verdict = (side, outcome) => (side === outcome ? 'correct' : 'incorrect');

const compare = (rows, candidate, incumbent = 'recorded') =>
  summarizePairedVerdicts(
    rows.map(({ calls, outcome }) => ({
      incumbent: verdict(calls[incumbent], outcome),
      candidate: verdict(calls[candidate], outcome),
    })),
  );

const byRegime = (rows, candidate) =>
  Object.fromEntries(
    ['bullish', 'bearish', 'ranging', 'choppy', 'transitional'].map((name) => [
      name,
      compare(
        rows.filter((row) => row.regime === name),
        candidate,
      ),
    ]),
  );

// New receipts freeze both choices. This comparison needs no reconstructed
// candles and remains separate from the pre-existing version's archive.
export const summarizeRecordedRegimes = (rows) => {
  const pairs = [];
  for (const row of rows) {
    const current = row.technical.marketRegime;
    const baseline = row.technical.trend.weighting?.baseline?.side;
    if (
      current?.schemaVersion !== 'market-regime-v1' ||
      !['UP', 'DOWN'].includes(baseline) ||
      current.endAt !== row.technical.anchor.eventAt ||
      current.price !== row.technical.anchor.price ||
      !(current.endAt <= current.availableAt && current.availableAt <= row.cutoff)
    )
      continue;
    pairs.push({
      ...row,
      regime: current.regime,
      calls: { recorded: baseline, weighted: row.calls.recorded },
    });
  }
  return {
    paired: pairs.length,
    byVersion: Object.fromEntries(
      [...new Set(pairs.map((row) => row.version))].map((version) => {
        const calls = pairs.filter((row) => row.version === version);
        return [
          version,
          {
            overall: compare(calls, 'weighted'),
            byRegime: byRegime(calls, 'weighted'),
            recentRecordedMonitoringByRegime: summarizeRecent(calls, 'weighted'),
          },
        ];
      }),
    ),
  };
};

// Compare a single risk observation per round. Its target here is whether
// the official settlement disagreed with the original call.
const calibration = (rows) => {
  const examples = rows
    .filter(
      ({ monitoring }) =>
        Number.isFinite(monitoring?.adverseProbability) &&
        monitoring.adverseProbability >= 0 &&
        monitoring.adverseProbability <= 1,
    )
    .map(({ monitoring, calls, outcome }) => ({
      probability: monitoring.adverseProbability,
      lost: Number(calls.recorded !== outcome),
    }));
  const bins = Array.from({ length: 5 }, (_, index) => {
    const group = examples.filter(
      ({ probability }) => Math.min(4, Math.floor(5 * probability)) === index,
    );
    return {
      from: index / 5,
      to: (index + 1) / 5,
      n: group.length,
      meanProbability: mean(group.map((row) => row.probability)),
      lossFrequency: mean(group.map((row) => row.lost)),
    };
  });
  return {
    target:
      'First valid Coinbase adverse-close estimate 7 to 8 minutes after open, scored against official settlement loss.',
    n: examples.length,
    brier: mean(examples.map(({ probability, lost }) => (probability - lost) ** 2)),
    bins,
  };
};

export const summarizeRecordedMonitoring = (rows) => {
  const summarize = (flag) => {
    const warnings = rows.filter((row) => row.monitoring[flag]);
    const correct = warnings.filter(({ calls, outcome }) => calls.recorded !== outcome).length;
    const observed = {
      warnings: warnings.length,
      correct,
      falseWarnings: warnings.length - correct,
      accuracy: fraction(correct, warnings.length),
    };
    // A loss without a sale warning cannot establish a missed sale opportunity.
    if (flag === 'earlySale') return observed;
    return {
      ...observed,
      missedLosses: rows.filter(
        ({ calls, outcome, monitoring }) =>
          calls.recorded !== outcome && !monitoring[flag] && monitoring.covered,
      ).length,
      lossesWithUnknownCoverage: rows.filter(
        ({ calls, outcome, monitoring }) =>
          calls.recorded !== outcome && !monitoring[flag] && !monitoring.covered,
      ).length,
    };
  };
  return {
    resolved: rows.length,
    losses: rows.filter(({ calls, outcome }) => calls.recorded !== outcome).length,
    covered: rows.filter((row) => row.monitoring.covered).length,
    warning: summarize('warning'),
    confirmedReversal: summarize('reversal'),
    considerEarlySale: {
      ...summarize('earlySale'),
      firstIssuedInFinalMinute: rows.filter(
        ({ monitoring }) =>
          monitoring.earlySale &&
          monitoring.earlySaleLeadMs > 0 &&
          monitoring.earlySaleLeadMs <= 60_000,
      ).length,
    },
    midRoundAdverseRisk: calibration(rows),
  };
};

// Keep the warning labels attached to the call that was monitored, even
// when a hypothetical projection would have changed its direction.
const summarizeRecent = (rows, original = 'recorded') => {
  const recent = rows.slice(-REGIME_FOLD_SIZE).filter((row) => row.monitoring);
  return Object.fromEntries(
    [...new Set(recent.map((row) => row.regime))].map((regime) => {
      const group = recent
        .filter((row) => row.regime === regime)
        .map((row) => ({ ...row, calls: { recorded: row.calls[original] } }));
      const { resolved, losses, covered, warning, confirmedReversal, considerEarlySale } =
        summarizeRecordedMonitoring(group);
      return [
        regime,
        {
          resolved,
          losses,
          covered,
          falseWarnings: warning.falseWarnings,
          missedWarnings: warning.missedLosses,
          unknownWarnings: warning.lossesWithUnknownCoverage,
          falseReversals: confirmedReversal.falseWarnings,
          missedReversals: confirmedReversal.missedLosses,
          unknownReversals: confirmedReversal.lossesWithUnknownCoverage,
          earlySales: considerEarlySale.warnings,
          earlySalesBeforeLoss: considerEarlySale.correct,
        },
      ];
    }),
  );
};

// Descriptive pairwise correlations on the same opening observations. Use
// signed Supertrend context, not its dollar price, and a fixed lag/window.
const summarizeCorrelations = (rows) => {
  const samples = rows.map(({ readings: r }) => [
    r.erFast,
    r.erSlow,
    r.chop,
    r.atrPercentile,
    r.adx,
    r.bandwidth,
    { bullish: 1, bearish: -1 }[r.supertrendSide],
    r.autocorrelation.find(({ window, lag }) => window === 180 && lag === 5)?.value,
  ]);
  const fields = [
    'erFast',
    'erSlow',
    'chop',
    'atrPercentile',
    'adx',
    'bandwidth',
    'supertrendSign',
    'returnLag5Window180',
  ];
  const pairs = [];
  for (let i = 0; i < fields.length; i++) {
    for (let j = i + 1; j < fields.length; j++) {
      const paired = samples.filter(
        (sample) => Number.isFinite(sample[i]) && Number.isFinite(sample[j]),
      );
      const xMean = mean(paired.map((sample) => sample[i]));
      const yMean = mean(paired.map((sample) => sample[j]));
      let xx = 0,
        yy = 0,
        xy = 0;
      for (const sample of paired) {
        const x = sample[i] - xMean;
        const y = sample[j] - yMean;
        xx += x * x;
        yy += y * y;
        xy += x * y;
      }
      pairs.push({
        x: fields[i],
        y: fields[j],
        n: paired.length,
        r:
          paired.length >= 3 && xx * yy > 0
            ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)))
            : null,
      });
    }
  }
  return pairs;
};

const selectTrial = (training) => {
  // Ties retain the incumbent first, then the earliest named trial.
  let selected = 'recorded';
  let high = -1;
  for (const trial of ['recorded', ...Object.keys(REGIME_TRIALS)]) {
    const correct = training.filter(({ calls, outcome }) => calls[trial] === outcome).length;
    if (correct > high) {
      high = correct;
      selected = trial;
    }
  }
  return selected;
};

// One model version at a time. A label finalized late cannot enter an
// earlier fold, even if its 15-minute contract had already expired.
export const evaluateRegimeFolds = (rows, blockSize = REGIME_FOLD_SIZE) => {
  if (!Number.isSafeInteger(blockSize) || blockSize < 1) throw new Error('Invalid fold size.');
  const ordered = [...rows].sort((a, b) => a.startsAt - b.startsAt);
  if (!ordered.length) return { paired: 0, resolved: 0, folds: [], heldOut: null };
  const folds = [],
    heldOut = [];
  for (let i = blockSize; i < ordered.length;) {
    const cutoff = ordered[i].cutoff;
    const training = ordered
      .slice(0, i)
      .filter(
        (row) => row.outcome && Number.isSafeInteger(row.outcomeAt) && row.outcomeAt <= cutoff,
      );
    if (training.length < blockSize) {
      i++;
      continue;
    }
    const selected = selectTrial(training);
    const block = ordered.slice(i, i + blockSize);
    const test = block.filter((row) => row.outcome);
    folds.push({
      cutoff,
      train: training.length,
      selected,
      eligible: block.length,
      ...compare(test, selected),
    });
    heldOut.push(
      ...test.map((row) => ({ ...row, calls: { ...row.calls, selected: row.calls[selected] } })),
    );
    i += blockSize;
  }
  const resolved = ordered.filter((row) => row.outcome);
  return {
    paired: ordered.length,
    resolved: resolved.length,
    standardAll: compare(resolved, 'standard'),
    byRegimeAll: byRegime(resolved, 'standard'),
    recentRecordedMonitoringByRegime: summarizeRecent(resolved),
    correlations: ordered.length >= 3 ? summarizeCorrelations(ordered) : [],
    folds,
    heldOut: heldOut.length
      ? {
          selected: compare(heldOut, 'selected'),
          byDefaultRegime: byRegime(heldOut, 'selected'),
          trials: Object.fromEntries(
            Object.keys(REGIME_TRIALS).map((name) => [name, compare(heldOut, name)]),
          ),
          // Here the full default engine is the incumbent. Positive changes
          // favor removing the indicator, negative changes favor retaining it.
          withoutIndicator: Object.fromEntries(
            REGIME_ABLATIONS.map((name) => [name, compare(heldOut, name, 'standard')]),
          ),
        }
      : null,
  };
};
