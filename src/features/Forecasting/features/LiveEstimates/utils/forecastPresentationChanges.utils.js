const maxChanges = 32;

const byKey = (items, key) => new Map((items ?? []).map((item) => [item[key], item]));
const describe = (...values) => values.filter((value) => value != null && value !== '').join(' / ');
const feedStatus = (feed) =>
  feed
    ? describe(feed.available ? 'available' : 'unavailable', feed.reason, feed.transportStatus)
    : null;
const horizonStatus = (horizon) =>
  horizon ? describe(horizon.status, ...(horizon.reasons ?? [])) : null;

/** Compare observable evidence at two cutoffs. A missing pattern in the bounded
 * display is not evidence that the formation failed or expired. */
export const getForecastPresentationChanges = (previous, current) => {
  const changes = [];
  let omittedChanges = 0;
  const add = (kind, subject, from, to) => {
    if ((from ?? null) === (to ?? null)) return;
    if (changes.length < maxChanges)
      changes.push({ kind, subject, from: from ?? null, to: to ?? null });
    else omittedChanges += 1;
  };
  if (!current) return { changes, omittedChanges };
  if (!previous || previous.ticker !== current.ticker) {
    add('initial', 'Observation', null, 'first observation');
    return { changes, omittedChanges };
  }
  if (previous.asOf >= current.asOf) return { changes, omittedChanges };

  for (const name of new Set([...Object.keys(previous.versions), ...Object.keys(current.versions)]))
    add('version', name, previous.versions[name], current.versions[name]);
  const priorFeeds = byKey(previous.feeds, 'sourceId');
  const feeds = byKey(current.feeds, 'sourceId');
  for (const source of new Set([...priorFeeds.keys(), ...feeds.keys()]))
    add('feed_status', source, feedStatus(priorFeeds.get(source)), feedStatus(feeds.get(source)));
  const oldShadow = previous.settlement.shadow;
  const shadow = current.settlement.shadow;
  add(
    'settlement_status',
    'V2 settlement',
    describe(oldShadow.status, oldShadow.reason),
    describe(shadow.status, shadow.reason),
  );
  for (const [key, label] of [
    ['observedSampleCount', 'Verified V2 observed'],
    ['missingElapsedSampleCount', 'Verified V2 missing elapsed'],
    ['futureSampleCount', 'Verified V2 future'],
  ])
    add('settlement_slots', label, oldShadow[key], shadow[key]);
  add(
    'settlement_slots',
    'Incumbent final-minute readings',
    previous.settlement.incumbent.observedSampleCount,
    current.settlement.incumbent.observedSampleCount,
  );
  add(
    'settlement_status',
    'Incumbent availability',
    String(previous.settlement.incumbent.available),
    String(current.settlement.incumbent.available),
  );
  for (const key of ['modelId', 'modelVersion'])
    add(
      'version',
      'Incumbent ' + key,
      previous.settlement.incumbent[key],
      current.settlement.incumbent[key],
    );
  add('reference_side', 'Current position', previous.position.side, current.position.side);
  add(
    'reference_source',
    'Price source',
    previous.position.reference?.sourceId,
    current.position.reference?.sourceId,
  );
  add(
    'reference_price',
    'Reference USD per BTC',
    previous.position.reference?.price,
    current.position.reference?.price,
  );
  const previousAdjustments = byKey(previous.settlement.incumbent.pressureAdjustments, 'sourceId');
  const adjustments = byKey(current.settlement.incumbent.pressureAdjustments, 'sourceId');
  for (const source of new Set([...previousAdjustments.keys(), ...adjustments.keys()]))
    add(
      'pressure_adjustment',
      source + ' incumbent percentage points',
      previousAdjustments.get(source)?.percentagePoints,
      adjustments.get(source)?.percentagePoints,
    );

  const previousHorizons = byKey(previous.horizons, 'horizonSeconds');
  for (const horizon of current.horizons) {
    const prior = previousHorizons.get(horizon.horizonSeconds);
    const label = horizon.horizonSeconds + 's';
    add('horizon_status', label, horizonStatus(prior), horizonStatus(horizon));
    add('horizon_status', label + ' direction', prior?.direction, horizon.direction);
    for (const key of ['modelId', 'modelVersion'])
      add('version', label + ' ' + key, prior?.[key], horizon[key]);
  }
  const previousFrames = byKey(previous.frames, 'intervalSeconds');
  for (const frame of current.frames) {
    const prior = previousFrames.get(frame.intervalSeconds);
    const priorPivots = byKey(prior?.pivots, 'id');
    const priorPatterns = byKey(prior?.patterns, 'id');
    const label = frame.intervalSeconds + 's / ';
    add('regime', label + 'Chart regime', prior?.regime?.direction, frame.regime?.direction);
    add('alignment', label + 'Parent timeframe', prior?.parent?.alignment, frame.parent?.alignment);
    for (const pattern of frame.patterns ?? [])
      add(
        'pattern_state',
        label + describe(pattern.type, pattern.id),
        priorPatterns.get(pattern.id)?.state,
        pattern.state,
      );
    for (const pivot of frame.pivots ?? []) {
      if (!priorPivots.has(pivot.id))
        add('pivot_observed', label + pivot.id, null, pivot.kind ?? pivot.type ?? 'observed');
    }
    const priorHypotheses = byKey(prior?.hypotheses, 'id');
    for (const hypothesis of frame.hypotheses ?? []) {
      const earlier = priorHypotheses.get(hypothesis.id);
      const subject = label + hypothesis.id;
      add('confirmation', subject, earlier?.status, hypothesis.status);
      for (const [family, alignment] of Object.entries(hypothesis.alignment ?? {}))
        add('alignment', subject + ' / ' + family, earlier?.alignment?.[family], alignment);
      // Cue IDs reference the actual contributing observations. A family can
      // remain supportive while the particular evidence used by the engine changes.
      for (const key of ['supporters', 'contradictions']) {
        const priorIds = new Set(earlier?.[key] ?? []);
        const ids = new Set(hypothesis[key] ?? []);
        for (const id of ids)
          if (!priorIds.has(id))
            add('confirmation', subject + ' / ' + key + ' / ' + id, null, 'observed');
        for (const id of priorIds)
          if (!ids.has(id))
            add('confirmation', subject + ' / ' + key + ' / ' + id, 'observed', null);
      }
    }
  }
  return { changes, omittedChanges };
};

/** Errors are observations too. Comparisons only cross strictly increasing cutoffs
 * for the same contract and observer, and never infer a chart change across a failure. */
export const getForecastObservationChanges = (previous, current) => {
  const sameStream =
    previous && previous.ticker === current.ticker && previous.streamId === current.streamId;
  const prior = sameStream ? previous : null;
  if (prior && prior.asOf >= current.asOf) return { changes: [], omittedChanges: 0 };
  if (current.errorCode || prior?.errorCode) {
    const from = prior ? (prior.errorCode ?? 'available') : null;
    const to = current.errorCode ?? 'available';
    return {
      changes: from === to ? [] : [{ kind: 'observation_error', subject: 'Projection', from, to }],
      omittedChanges: 0,
    };
  }
  return getForecastPresentationChanges(prior?.snapshot, current.snapshot);
};
