import { sameMonitoringSeries } from './roundStructureAssessment.utils';

const isCurrentFrame = (frame, cutoff) => {
  const width = frame?.intervalSeconds * 1000;
  return (
    frame?.endAt === Math.floor(cutoff / width) * width &&
    frame.availableAt >= frame.endAt &&
    frame.availableAt <= cutoff
  );
};

// A directional regime can come entirely from the last few closes. Preserve
// the separate pivot and break receipts for the frame the path actually used.
export const readOpeningStructure = (issue, structure, paths) => {
  const evidence = paths.evidence;
  if (!evidence) return [];
  const frame = structure?.timeframes?.find(
    (item) =>
      item.intervalSeconds === evidence.frameIntervalSeconds &&
      item.endAt === evidence.frameEndAt &&
      sameMonitoringSeries(item, issue.series) &&
      isCurrentFrame(item, issue.decisionAt),
  );
  const signals = (frame?.regime?.evidence ?? []).filter(
    (item) =>
      item.kind !== 'close-path' &&
      Number.isSafeInteger(item.observedAt) &&
      item.observedAt > 0 &&
      item.observedAt <= structure.decisionAt,
  );
  // A constant series is classified as consolidation too. A range
  // projection needs actual swings between its boundaries.
  const changes = frame?.regime?.measurements?.directionChanges;
  if (changes >= 2 && evidence.descriptors.includes('consolidation'))
    signals.push({
      kind: 'consolidation',
      directionChanges: changes,
      observedAt: frame.availableAt,
    });
  return signals;
};

const isFormed = (pattern) => ['formed', 'confirmed'].includes(pattern?.state);

const readChartPattern = (chart, direction, cutoff) => {
  const horizon = chart.roundHorizon;
  const frame = chart.timeframes?.find((item) => item.intervalSeconds === horizon?.intervalSeconds);
  const outlook =
    horizon?.mode === 'trained' ? horizon.modelEvidence?.chartOutlook : horizon?.outlook;
  if (
    horizon?.status !== 'issued' ||
    outlook !== direction ||
    horizon.confirmationStatus === 'contradicted' ||
    !isCurrentFrame(frame, cutoff)
  )
    return null;
  const pattern = horizon.primaryPattern;
  const formation = frame.formations?.find((item) => item.id === pattern?.id);
  if (
    isFormed(pattern) &&
    pattern.bias === direction &&
    formation?.type === pattern.type &&
    formation.state === pattern.state &&
    formation.bias === direction &&
    formation.updatedAt <= cutoff &&
    formation.expiresAt > cutoff
  )
    return { type: pattern.type, id: pattern.id, intervalSeconds: frame.intervalSeconds };
  if (
    [
      'rejection',
      'repeated-rejection',
      'acceptance',
      'retest',
      'failed-breakout',
      'failed-breakdown',
      'change-of-character',
    ].includes(horizon.hypothesis) &&
    horizon.invalidations?.length
  )
    return {
      type: horizon.hypothesis,
      intervalSeconds: frame.intervalSeconds,
      level: horizon.invalidations[0],
    };
  return null;
};

// A chart forecast may corroborate the shorter pattern behind the primary
// path. The side must match the move *inside* the round, even for a trained model.
export const getOpeningPattern = (trend, paths, chart, cutoff) => {
  const direction = trend.side === 'UP' ? 'bullish' : 'bearish';
  const primary = trend.method === 'primary_path_trend';
  if (!primary) {
    const pattern = readChartPattern(chart, direction, cutoff);
    if (pattern) return { ...pattern, direction };
  }
  const evidence = paths?.evidence;
  if (
    !evidence ||
    evidence.contestedLevelNearby ||
    evidence.formation?.competing ||
    evidence.confirmation === 'contradicted'
  )
    return null;
  const { formation, frameIntervalSeconds: intervalSeconds } = evidence;
  const width = intervalSeconds * 1000;
  if (
    evidence.frameEndAt !== Math.floor(cutoff / width) * width ||
    evidence.frameAvailableAt > cutoff
  )
    return null;
  const base = { intervalSeconds, direction };
  if (isFormed(formation) && formation.availableAt <= cutoff && formation.direction === direction)
    return { ...base, type: formation.type, id: formation.id };

  const signals = (chart.structureSignals ?? []).filter(
    (item) => item.direction === direction && item.observedAt <= cutoff,
  );
  const event = signals.find(
    (item) => ['breakout', 'breakdown', 'possible-reversal'].includes(item.kind) && item.eventId,
  );
  if (event) return { ...base, type: event.type ?? event.kind, id: event.eventId };
  const labels = direction === 'bullish' ? ['HH', 'HL'] : ['LH', 'LL'];
  if (
    evidence.regime === direction &&
    labels.every((label) =>
      signals.some(
        (item) =>
          item.kind === 'confirmed-pivot-comparison' &&
          item.label === label &&
          item.pivotIds?.length === 2,
      ),
    )
  )
    return { ...base, type: 'confirmed-swings', labels };

  const path = paths.paths?.find((item) => item.id === paths.primaryPathId);
  if (!primary || path?.direction !== direction) return null;
  if (
    ['range_reversion', 'return_to_range'].includes(path.kind) &&
    evidence.descriptors.includes('consolidation') &&
    evidence.observedRange.upper > evidence.observedRange.lower &&
    chart.structureSignals?.some(
      (item) =>
        item.kind === 'consolidation' && item.directionChanges >= 2 && item.observedAt <= cutoff,
    )
  )
    return { ...base, type: path.kind, objective: path.objective };
  if (['rejection_up', 'rejection_down'].includes(path.kind)) {
    const level = evidence.boundaries.find((entry) => path.evidenceIds.includes(entry.id));
    if (level?.reaction && level.confirmationStatus === 'confirmed')
      return { ...base, type: level.reaction, id: level.id };
  }
  return null;
};
