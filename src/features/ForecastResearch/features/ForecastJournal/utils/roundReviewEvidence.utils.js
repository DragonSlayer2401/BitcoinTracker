import { readRoundAssessmentTrajectory } from '../../EventDatasets/utils/roundMonitoringEvaluation.utils';
import { readRoundReversalPoint } from '../../EventDatasets/utils/roundReversalReplay.utils';
import { reviewMarketPressure } from './roundPressureReview.utils';
import { getOpeningReviewSignals } from './openingReviewSignals.utils';

const readable = (reason) =>
  typeof reason === 'string' ? reason.replaceAll('_', ' ') : 'structure weakened';
const duration = (ms) =>
  ms >= 60_000
    ? (ms / 60_000).toFixed(1).replace(/\.0$/, '') + ' min'
    : Math.floor(ms / 1000) + ' s';
const isWarning = (point) => ['weakening', 'confirmed-reversal'].includes(point.status);
const opposite = (side) => (side === 'UP' ? 'DOWN' : 'UP');

const warningCoverage = (round, usable) => {
  if (!usable.length) return false;
  const times = [round.startsAt, ...usable.map((item) => item.issuedAt), round.expiresAt];
  return times.every((time, index) => !index || time - times[index - 1] <= 60_000);
};

const readFirstContrary = (opening, trajectory, points, shock) => {
  if (!opening?.decision) return null;
  const { round, technical, decision } = opening;
  const observations = [];
  const add = (observedAt, issuedAt, reason, phase) =>
    observations.push({
      observedAt,
      issuedAt,
      remainingMs: round.expiresAt - observedAt,
      reason,
      phase,
    });
  // The recorded chart signals are relative to its own horizon outlook.
  const chart = technical.chart?.roundHorizon;
  const label = chart?.direction ?? chart?.outlook;
  const chartSide = { up: 'UP', down: 'DOWN', bullish: 'UP', bearish: 'DOWN' }[label];
  const { conflicting } = getOpeningReviewSignals(technical, decision.side);
  if (chartSide === opposite(decision.side) || conflicting.length) {
    add(
      technical.decisionAt,
      decision.issuedAt,
      chartSide === opposite(decision.side)
        ? 'Chart outlook opposed the call'
        : 'Opening chart included conflicting signals',
      'opening',
    );
  }
  if (shock.firstOpposing) {
    const move = shock.firstOpposing;
    add(
      move.observableAt,
      null,
      move.description,
      move.observableAt <= technical.decisionAt ? 'opening' : 'later',
    );
  }
  for (const [index, point] of points.entries()) {
    if (!point.hasChartEvidence) continue;
    const thesis = trajectory[index].thesis;
    const evidence = thesis.evidence;
    const role = decision.side === 'UP' ? 'support' : 'resistance';
    for (const level of [
      evidence.invalidation,
      ...(evidence.boundaries ?? []).filter((row) => row?.role === role),
    ]) {
      if (
        Number.isSafeInteger(level?.brokeAt) &&
        Number.isSafeInteger(level.breakAvailableAt) &&
        level.brokeAt >= round.startsAt &&
        level.brokeAt <= level.breakAvailableAt &&
        level.breakAvailableAt <= point.observedAt
      )
        add(
          level.breakAvailableAt,
          point.issuedAt,
          level === evidence.invalidation
            ? 'Opening invalidation level broke'
            : 'Opening ' + role + ' broke',
          'later',
        );
    }
    const opposingChart = Object.hasOwn(thesis, 'settlementRisk')
      ? thesis.technicalDirection === (decision.side === 'UP' ? 'bullish' : 'bearish') &&
        ['at-risk', 'deteriorating', 'invalidated'].includes(thesis.status)
      : isWarning(point);
    if (opposingChart) add(point.observedAt, point.issuedAt, readable(thesis.reason), 'later');
  }
  return observations.sort((a, b) => a.observedAt - b.observedAt)[0] ?? null;
};

export const reviewRoundEvidence = ({
  opening,
  assessments = [],
  officialSide,
  asOf,
  issueStatus = 'issued',
  outcomeStatus,
}) => {
  const { round, decision, technical } = opening ?? {};
  const side =
    issueStatus === 'issued' && ['UP', 'DOWN'].includes(decision?.side) ? decision.side : null;
  const resolved = ['UP', 'DOWN'].includes(officialSide);
  const archive = {
    acceptedAssessments: 0,
    excludedAssessments: 0,
    duplicateAssessments: 0,
    conflictingTrajectories: 0,
  };
  const live = assessments.filter((item) => !item?.outcome);
  const trajectory =
    side && technical
      ? readRoundAssessmentTrajectory({ opening, assessments: live }, asOf, archive)
      : [];
  const points = trajectory.map(readRoundReversalPoint);
  // A post-close receipt can complete the last tape interval. It can never issue a warning.
  const settled = side
    ? assessments.filter(
        (item) =>
          item?.schemaVersion === 'round-monitoring-v1' &&
          item.outcome &&
          item.round?.key === round.key &&
          item.round.startsAt === round.startsAt &&
          item.round.expiresAt === round.expiresAt &&
          item.openingIssuedAt === opening.technicalIssuedAt &&
          item.openingDecisionAt === decision.issuedAt &&
          Number.isSafeInteger(item.issuedAt) &&
          item.observedAt >= round.expiresAt &&
          item.observedAt <= item.issuedAt &&
          item.issuedAt <= asOf,
      )
    : [];
  const shock = reviewMarketPressure(side ? opening : { round }, [...trajectory, ...settled]);
  const usable = points.filter((point) => point.status !== 'unavailable');
  const covered = warningCoverage(round, usable);
  const firstWarning = usable.find(isWarning);
  const firstContrary = side ? readFirstContrary(opening, trajectory, points, shock) : null;
  const correct = side && resolved ? side === officialSide : null;
  const warningStatus = !side
    ? 'unknown'
    : !resolved
      ? 'unresolved'
      : firstWarning
        ? correct
          ? 'false-warning'
          : 'helpful'
        : covered
          ? correct
            ? 'quiet'
            : 'missed'
          : 'unknown';
  const warning = {
    status: warningStatus,
    reason: Number.isFinite(firstWarning?.adverseProbability)
      ? 'Estimated chance of an unfavorable Coinbase close was ' +
        Math.round(firstWarning.adverseProbability * 100) +
        '%.'
      : firstWarning
        ? readable(firstWarning.reason)
        : null,
    observedAt: firstWarning?.observedAt ?? null,
    issuedAt: firstWarning?.issuedAt ?? null,
    remainingMs: firstWarning ? round.expiresAt - firstWarning.issuedAt : null,
    usableChecks: usable.length,
    recordedChecks: points.length,
    covered,
  };
  const classifications = [];
  const text = [];
  const resolutionFailure = outcomeStatus === 'conflicting' || outcomeStatus === 'unmatched';
  if (side) {
    text.push(
      resolved
        ? 'The opening ' + side + ' call settled ' + officialSide + '.'
        : resolutionFailure
          ? 'The opening ' + side + ' call has ' + outcomeStatus + ' settlement evidence.'
          : 'The opening ' + side + ' call awaits official settlement.',
    );
    if (correct) classifications.push('correct-call');
  } else {
    text.push(
      'No verified pre-open prediction.' +
        (resolved
          ? ' Official settlement was ' + officialSide + '.'
          : ' Official settlement is unresolved.'),
    );
  }
  if (firstContrary) {
    const when =
      firstContrary.observedAt <= technical.decisionAt
        ? 'At the decision cutoff'
        : firstContrary.observedAt < round.startsAt
          ? 'Before the round opened'
          : duration(firstContrary.observedAt - round.startsAt) + ' after open';
    text.push(when + ', the first recorded contrary evidence was “' + firstContrary.reason + '”.');
  }
  const support = usable.find((point) => point.status === 'supported');
  const reversal = usable.find((point) => point.status === 'confirmed-reversal');
  const possibleReversal =
    !reversal &&
    correct === false &&
    support &&
    usable.some((point) => point.issuedAt > support.issuedAt && point.status === 'weakening');
  if (reversal) {
    classifications.push('later-reversal');
    text.push(
      Number.isFinite(reversal.adverseProbability)
        ? 'The monitor projected a high probability of an unfavorable settlement.'
        : 'The monitor confirmed a structural reversal.',
    );
  } else if (possibleReversal) {
    classifications.push('possible-later-reversal');
    text.push('Support weakened. A later reversal is possible but unconfirmed.');
  }
  if (firstWarning)
    text.push(
      'The monitor warned with ' +
        duration(warning.remainingMs) +
        ' remaining' +
        (correct === true ? ' and the opening call still won.' : '.'),
    );
  if (shock.status === 'detected') {
    classifications.push('exceptional-move');
    for (const [key, when] of [
      ['beforeCall', 'before the call'],
      ['afterCall', 'after the call'],
      ['straddlingCall', 'across the call cutoff'],
      ['lateReceipt', 'before the cutoff, documented outside the opening snapshot'],
    ]) {
      if (shock[key]) text.push('Coinbase recorded ' + shock[key].description + ' ' + when + '.');
    }
  }
  const failed = points.find(
    (point) =>
      point.status === 'unavailable' &&
      /missing|invalid_|stale|delayed|mismatch|received_after|unavailable_at_cutoff/.test(
        point.reason,
      ),
  );
  if (
    failed ||
    archive.conflictingTrajectories ||
    archive.excludedAssessments ||
    ['invalid', 'conflicting'].includes(issueStatus) ||
    resolutionFailure
  ) {
    classifications.push('data-failure');
    text.push(
      failed
        ? 'A monitoring check lacked usable data (' + readable(failed.reason) + ').'
        : 'Some recorded evidence failed validation.',
    );
  }
  if (correct === false && covered && !reversal && !classifications.length) {
    classifications.push('ordinary-mistake');
    text.push(
      shock.status === 'unknown'
        ? 'The loss fits an ordinary miss. Incomplete tape leaves an exceptional move possible.'
        : 'Regular checks found no confirmed reversal or exceptional move.',
    );
  }
  if (
    !side ||
    !resolved ||
    !usable.length ||
    (!covered && correct === false && !reversal) ||
    (correct === false && !classifications.length)
  ) {
    classifications.push('insufficient-evidence');
    text.push('Evidence is insufficient to establish the sequence of events.');
  }
  if (
    classifications.filter((reason) =>
      [
        'ordinary-mistake',
        'later-reversal',
        'possible-later-reversal',
        'exceptional-move',
        'data-failure',
      ].includes(reason),
    ).length > 1
  )
    text.push('Several explanations fit the record.');
  return { classifications, explanation: text.join(' '), warning, firstContrary, shock };
};
