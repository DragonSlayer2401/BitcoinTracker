// @ts-check
// An archived feature row may arrive in a wider research envelope. Select the
// public forecast fields at each level; evidence descriptions are never features.
const pick = (record, keys) => {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  return Object.fromEntries(
    keys.flatMap((key) => {
      const value = record[key];
      return value === null ||
        typeof value === 'string' ||
        typeof value === 'boolean' ||
        Number.isFinite(value)
        ? [[key, value]]
        : [];
    }),
  );
};
const strings = (values) =>
  Array.isArray(values) ? values.filter((value) => typeof value === 'string') : [];
const records = (values, project) =>
  Array.isArray(values)
    ? values
        .filter((value) => value && typeof value === 'object' && !Array.isArray(value))
        .map(project)
    : [];
const boundary = (rule) =>
  rule && {
    ...pick(rule, [
      'kind',
      'price',
      'observedAt',
      'pivotId',
      'comparison',
      'endAt',
      'slopePerBar',
      'issuedAt',
    ]),
    ...(rule.breach === undefined
      ? {}
      : { breach: pick(rule.breach, ['endAt', 'close', 'observedAt', 'levelKnownAtClose']) }),
  };
const parentFrame = (frame) =>
  pick(frame, ['intervalSeconds', 'endAt', 'availableAt', 'close', 'direction']);
const venueHealth = (health) =>
  pick(health, [
    'reason',
    'markerEventAt',
    'markerReceivedAt',
    'markerAvailableAt',
    'maxInputAvailableAt',
    'maxInputReceivedAt',
    'clockScope',
    'sourceAgeMs',
    'receiptAgeMs',
  ]);

export const describeDirectionalEvidence = (row) => {
  const source = row?.evidence;
  const regime = source?.regime;
  const parent = source?.parent;
  const pressure = source?.pressure;
  return {
    anchor: pick(row?.anchor, [
      'sourceId',
      'instrument',
      'currency',
      'id',
      'recordingId',
      'provenance',
      'eventAt',
      'receivedAt',
      'availableAt',
      'revision',
      'amendedAt',
      'price',
    ]),
    objectives: records(row?.objectives, (objective) =>
      pick(objective, [
        'formationId',
        'type',
        'category',
        'state',
        'bias',
        'geometryIssuedAt',
        'firstDetectedAt',
        'expiresAt',
        'geometryQuality',
        'bullish',
        'bearish',
        'objectiveAt',
      ]),
    ),
    invalidations: records(row?.invalidations, (item) => ({
      ...pick(item, ['hypothesisId', 'kind']),
      rule: boundary(item.rule),
    })),
    evidence: source
      ? {
          timeframe: pick(source.timeframe, [
            'intervalSeconds',
            'status',
            'reason',
            'historyBoundary',
            'startAt',
            'endAt',
            'availableAt',
            'consecutiveBars',
            'awaitingPublication',
            'revised',
          ]),
          parent: parent
            ? {
                ...pick(parent, [
                  'sourceId',
                  'construction',
                  'recordingId',
                  'connectionId',
                  'availableAt',
                  'alignment',
                  'lowerRole',
                ]),
                lower: parentFrame(parent.lower),
                higher: parentFrame(parent.higher),
                higherRetracementBoundary: boundary(parent.higherRetracementBoundary),
              }
            : null,
          regime: regime
            ? {
                ...pick(regime, ['direction', 'reason']),
                descriptors: strings(regime.descriptors),
                evidence: records(regime.evidence, (item) => ({
                  ...pick(item, [
                    'kind',
                    'direction',
                    'startAt',
                    'endAt',
                    'observedAt',
                    'label',
                    'type',
                    'eventId',
                    'pivotId',
                    'zoneId',
                  ]),
                  ...(item.pivotIds ? { pivotIds: strings(item.pivotIds) } : {}),
                })),
              }
            : null,
          hypotheses: records(source.hypotheses, (item) => ({
            ...pick(item, ['id', 'kind', 'bias', 'status']),
            supporters: strings(item.supporters),
            contradictions: strings(item.contradictions),
          })),
          cues: records(source.cues, (cue) =>
            pick(cue, [
              'id',
              'family',
              'key',
              'direction',
              'quality',
              'effect',
              'pivotId',
              'availableAt',
              'sourceId',
              'seconds',
              'intervalSeconds',
            ]),
          ),
          indicators: Object.fromEntries(
            ['rsi', 'emaSpread', 'histogram', 'atr', 'realizedVolatility5'].map((key) => [
              key,
              pick(source.indicators?.[key], ['reason', 'sampleBars', 'warmupBars', 'unit']),
            ]),
          ),
          pressure: pressure
            ? {
                ...pick(pressure, [
                  'spotFlow',
                  'book',
                  'absorption',
                  'futuresFlow',
                  'futuresQuality',
                  'agreement',
                ]),
                spotHealth: venueHealth(pressure.spotHealth),
                futuresHealth: venueHealth(pressure.futuresHealth),
              }
            : null,
        }
      : null,
  };
};
