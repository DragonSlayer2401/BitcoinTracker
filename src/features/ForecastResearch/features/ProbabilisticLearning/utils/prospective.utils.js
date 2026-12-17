import { getAccuracyScore } from '../../DirectionalLearning/utils/accuracyScore.utils';
import { scoreProbabilities, compareMethod, mean, isProbability } from './probabilityScores.utils';
import { validSide, evidencePlan, closedCohort, pairedTest } from './sequentialEvidence.utils';

export { evidencePlan };
const accuracy = (rows, key) =>
  getAccuracyScore(rows.filter((row) => row[key] === row.outcome).length, rows.length);
const split = (rows, key) => {
  const groups = new Map();
  for (const row of rows) {
    const name = key(row) ?? 'Unavailable';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(row);
  }
  return [...groups].map(([name, items]) => ({ name, ...accuracy(items, 'direction') }));
};

const scoreVariant = (rows, key) =>
  scoreProbabilities(rows.map((row) => ({ ...row, probabilityUp: row[key] })));
export const prospectiveMetrics = (rows) => {
  const issued = rows.filter((row) => validSide(row.direction));
  const valid = rows.filter((row) => row.valid).length;
  const incumbent = rows.filter((row) => validSide(row.v2Direction));
  const shared = issued.filter((row) => validSide(row.v2Direction));
  const settled = issued.filter((row) => validSide(row.outcome));
  const pairs = settled.filter((row) => validSide(row.v2Direction));
  const newCoverage = settled.filter((row) => !validSide(row.v2Direction));
  const comparison = compareMethod(
    pairs.map((row) => ({
      startsAt: row.startsAt,
      outcome: row.outcome,
      predictions: { selected: row.direction, incumbent: row.v2Direction },
    })),
    'incumbent',
  );
  const disagreements = shared.filter((row) => row.direction !== row.v2Direction).length;
  return {
    scheduled: rows.length,
    valid,
    v2Issued: incumbent.length,
    v3Issued: issued.length,
    shared: shared.length,
    v2Only: incumbent.length - shared.length,
    v3Only: issued.length - shared.length,
    skipped: rows.length - issued.length - incumbent.length + shared.length,
    unresolved: rows.filter((row) => !validSide(row.outcome)).length,
    disagreements,
    disagreementRate: shared.length ? disagreements / shared.length : null,
    v2Coverage: rows.length ? incumbent.length / rows.length : null,
    v3Coverage: rows.length ? issued.length / rows.length : null,
    v2: accuracy(
      incumbent.filter((row) => validSide(row.outcome)),
      'v2Direction',
    ),
    v3: scoreProbabilities(settled),
    raw: scoreVariant(settled, 'rawProbabilityUp'),
    platt: scoreVariant(settled, 'plattProbabilityUp'),
    pairedV2: accuracy(pairs, 'v2Direction'),
    pairedV3: scoreProbabilities(pairs),
    newCoverage: scoreProbabilities(newCoverage),
    ...comparison,
    byRegime: split(settled, (row) => row.evidence?.regime),
    byPattern: split(settled, (row) => row.evidence?.pattern ?? 'No pattern'),
    byHour: split(settled, (row) => new Date(row.startsAt).getUTCHours()),
    byConfidence: split(
      settled,
      (row) =>
        Math.min(90, Math.floor(Math.max(row.probabilityUp, 1 - row.probabilityUp) * 10) * 10) +
        '–' +
        Math.min(
          100,
          Math.floor(Math.max(row.probabilityUp, 1 - row.probabilityUp) * 10) * 10 + 10,
        ) +
        '%',
    ),
  };
};

const validForecast = (row, role) =>
  row.role === role &&
  row.valid === true &&
  typeof row.artifactId === 'string' &&
  row.artifactId.length > 0 &&
  !row.reconstructed &&
  !row.synthetic &&
  isProbability(row.probabilityUp) &&
  row.direction === (row.probabilityUp >= 0.5 ? 'UP' : 'DOWN');

const digest = /^[a-f0-9]{64}$/;

// The repository verifies the receipt and clocks before preserving its reason.
// Even an active model has a shadow receipt when V2 had to make the live call.
export const isOperationalFault = (row, artifactId = row.artifactId) =>
  (row.reason === 'artifact_verification_failed' || row.reason === 'feature_or_inference_error') &&
  row.snapshot === true &&
  row.valid === false &&
  row.direction === null &&
  (row.role === 'active' || row.role === 'shadow') &&
  !row.synthetic &&
  !row.reconstructed &&
  row.artifactId === artifactId &&
  digest.test(artifactId) &&
  digest.test(row.sourceHash);

// Only this artifact's immutable, prospective calls reach this assessment.
// Historical diagnostics, pretraining examples and future artifacts never
// participate. Each invocation replays the same closed UTC blocks.
export const assessDeployment = (rows, trial = 1, active = false, asOf = null) => {
  const plan = evidencePlan(trial);
  const cohort = closedCohort(rows, plan, asOf);
  const progress = {
    ...plan,
    accumulated: cohort?.pairs.length ?? 0,
    statisticallySupported: false,
    promotionEligible: false,
  };
  if (!cohort)
    return {
      ...progress,
      action: 'collecting',
      reason: 'Duplicate or invalid prospective schedule.',
    };
  const { window, pairs, cutoff, atHorizon } = cohort;
  if (rows.some((row) => isOperationalFault(row)))
    return {
      ...progress,
      cutoff,
      action: active ? 'rolled_back' : 'rejected',
      reason: 'The deployed model failed verification or inference.',
    };
  const versions = new Set(
    window
      .filter((row) => validSide(row.v2Direction) || row.v2Version != null)
      .map((row) => row.v2Version),
  );
  if (
    versions.size > 1 ||
    [...versions].some((version) => typeof version !== 'string' || !version.trim())
  )
    return {
      ...progress,
      cutoff,
      action: active ? 'rolled_back' : 'rejected',
      reason: 'Missing or mixed incumbent model versions in the prospective cohort.',
    };
  const issued = window.filter((row) => validSide(row.direction));
  const role = active ? 'active' : 'shadow';
  if (
    issued.some((row) => !validForecast(row, role)) ||
    new Set(issued.map((row) => row.artifactId)).size > 1
  )
    return {
      ...progress,
      cutoff,
      action: active ? 'rolled_back' : 'rejected',
      reason: 'Missing or incompatible prospective forecasts, artifacts or probabilities.',
    };

  const comparison = pairedTest(pairs, plan, active);
  const assessment = {
    ...progress,
    comparison,
    cutoff,
    statisticallySupported: comparison.supported,
  };
  const meaningful = comparison.supported && comparison.gain >= plan.meaningfulGain;
  if (active) {
    if (meaningful)
      return {
        ...assessment,
        action: 'rolled_back',
        reason: 'Prospective performance deteriorated.',
      };
    return {
      ...assessment,
      action: atHorizon ? 'retained' : 'collecting',
      reason: atHorizon
        ? 'No rollback criterion met.'
        : 'Monitoring prospective paired performance.',
    };
  }
  const periods = Array.from({ length: 4 }, (_, i) =>
    pairedTest(
      pairs.slice(Math.floor((pairs.length * i) / 4), Math.floor((pairs.length * (i + 1)) / 4)),
      plan,
    ),
  );
  const newOnly = issued.filter((row) => !validSide(row.v2Direction));
  const lost = window.filter(
    (row) => validSide(row.v2Direction) && !validSide(row.direction),
  ).length;
  const coverageGain =
    pairs.length + lost
      ? (comparison.corrected - comparison.spoiled - comparison.unresolved - lost) /
        (pairs.length + lost)
      : null;
  const againstConstants = (sample) =>
    ['UP', 'DOWN'].map((side) => ({
      side,
      ...pairedTest(sample, plan, false, side),
    }));
  const novelChecks = newOnly.length ? againstConstants(newOnly) : [];
  const novel = getAccuracyScore(
    newOnly.filter((row) => row.outcome === row.direction).length,
    newOnly.length,
  );
  const benchmarks = againstConstants(issued);
  const scored = scoreProbabilities(issued);
  const base = mean(
    issued.filter((row) => validSide(row.outcome)).map((row) => Number(row.outcome === 'UP')),
  );
  const blockers = [];
  if (comparison.days < plan.minimumDays)
    blockers.push(
      'Paired calls cover ' + comparison.days + ' of ' + plan.minimumDays + ' minimum UTC dates.',
    );
  else if (!meaningful)
    blockers.push('More paired evidence is needed for a stable three-point advantage.');
  if (comparison.days >= plan.minimumDays && periods.some((period) => !(period.gain > 0)))
    blockers.push('The gain did not persist across all four periods.');
  if (lost > 0 && !(coverageGain >= plan.meaningfulGain))
    blockers.push('The advantage must survive counting missed incumbent calls as losses.');
  if (novelChecks.some((test) => !test.supported))
    blockers.push('Newly covered rounds need separate evidence against both constant directions.');
  if (
    comparison.days >= plan.minimumDays &&
    (!scored.scored ||
      benchmarks.some((test) => !test.supported) ||
      scored.brier >= base * (1 - base) ||
      scored.accuracy <= Math.max(base, 1 - base))
  )
    blockers.push('The model must beat simple direction and probability benchmarks.');
  const promotionEligible = blockers.length === 0;
  return {
    ...assessment,
    periods,
    novel,
    againstConstants: novelChecks,
    benchmarks,
    coverageGain,
    promotionEligible,
    action: promotionEligible ? 'promoted' : atHorizon ? 'rejected' : 'collecting',
    reason: blockers.join(' ') || 'Sequential paired, probability and coverage checks passed.',
  };
};

export const measureDrift = (rows) => {
  const recent = rows.filter((row) => row.direction && row.outcome);
  const n = Math.min(384, Math.floor(recent.length / 2));
  if (n < 96) return null;
  const earlier = recent.slice(-2 * n, -n),
    later = recent.slice(-n);
  const prior = scoreProbabilities(earlier),
    current = scoreProbabilities(later);
  const average = (items) => mean(items.map((row) => row.probabilityUp));
  const byFeature = Object.keys(later.at(-1).features ?? {})
    .flatMap((feature) => {
      const sample = (items) => items.map((row) => row.features?.[feature]).filter(Number.isFinite);
      const before = sample(earlier),
        after = sample(later);
      if (before.length < 2 || !after.length) return [];
      const center = mean(before);
      const sd = Math.sqrt(mean(before.map((x) => (x - center) ** 2)));
      return sd > 0
        ? [
            {
              feature,
              shift: (mean(after) - center) / sd,
              availabilityChange: (after.length - before.length) / n,
            },
          ]
        : [];
    })
    .sort((a, b) => Math.abs(b.shift) - Math.abs(a.shift));
  return {
    n,
    probabilityShift: average(later) - average(earlier),
    accuracyChange: current.accuracy - prior.accuracy,
    calibrationChange: current.ece - prior.ece,
    brierChange: current.brier - prior.brier,
    largestShifts: byFeature.slice(0, 10),
  };
};
