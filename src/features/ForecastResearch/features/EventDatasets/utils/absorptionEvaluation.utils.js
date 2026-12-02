// @ts-check
// Fixed before comparing outcomes. A venue hypothesis is evaluated against an independent
// BRTI endpoint. Venue prices and the USD index are never subtracted from one another.
export const absorptionEvaluationPolicy = Object.freeze({
  version: 'venue-absorption-brti-response-v1',
  observationSeconds: 30,
  horizonSeconds: 60,
  targetSourceId: 'cf-brti',
  labelWaitMs: 600_000,
  venueIds: Object.freeze(['coinbase-btc-usd', 'bybit-btcusdt']),
});

const increment = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

const validPrice = (row) =>
  [row.eventAt, row.receivedAt, row.availableAt].every(
    (clock) => Number.isSafeInteger(clock) && clock > 0,
  ) &&
  row.eventAt <= row.receivedAt &&
  row.receivedAt <= row.availableAt &&
  Number.isFinite(Number(row.price)) &&
  Number(row.price) > 0;

const describePrice = (row) =>
  row
    ? {
        eventAt: row.eventAt,
        receivedAt: row.receivedAt,
        availableAt: row.availableAt,
        price: Number(row.price),
      }
    : null;

const getResponse = (decision, label, asOf, provenance) => {
  const { decisionAt, snapshotId, indexSource } = decision;
  const { horizonSeconds, labelWaitMs, targetSourceId } = absorptionEvaluationPolicy;
  const dueAt = decisionAt + horizonSeconds * 1000;
  if (
    label.snapshotId !== snapshotId ||
    label.decisionAt !== decisionAt ||
    label.horizonSeconds !== horizonSeconds ||
    label.dueAt !== dueAt ||
    label.revisionCutoff !== dueAt + labelWaitMs
  )
    throw new Error('Forward label does not match the frozen decision and evaluation policy.');
  const anchor = indexSource?.available ? indexSource.latest : null;
  if (
    anchor &&
    (anchor.sourceId !== targetSourceId ||
      anchor.kind !== 'reference' ||
      anchor.instrument !== 'BRTI' ||
      anchor.currency !== 'USD' ||
      anchor.provenance !== provenance ||
      !validPrice(anchor) ||
      anchor.availableAt > decisionAt)
  )
    throw new Error('Invalid BRTI decision anchor chronology or price.');
  if (label.revisionCutoff > asOf) return { anchor, reason: 'label_vintage_open' };
  if (label.reason) return { anchor, reason: label.reason };
  const endpoint = label.endpoint;
  if (
    endpoint?.provenance !== provenance ||
    endpoint.eventAt !== dueAt ||
    !validPrice(endpoint) ||
    endpoint.availableAt > label.revisionCutoff ||
    (anchor && label.effectiveHorizonMs !== dueAt - anchor.eventAt)
  )
    throw new Error('Invalid BRTI endpoint chronology or price.');
  if (!anchor) return { anchor, endpoint, reason: 'missing_index_anchor' };
  const startPrice = Number(anchor.price);
  const endPrice = Number(endpoint.price);
  const logReturn = Math.log(endPrice / startPrice);
  if (
    !Number.isFinite(logReturn) ||
    label.displacement !== endPrice - startPrice ||
    label.logReturn !== logReturn
  )
    throw new Error('Forward price displacement does not reproduce from the frozen BRTI anchor.');
  return { anchor, endpoint, sign: Math.sign(endPrice - startPrice), logReturn };
};

const createCohort = () => ({
  candidates: {
    bullish: 0,
    bearish: 0,
    unlabeled: 0,
    withDirection: 0,
    againstDirection: 0,
    unchanged: 0,
  },
  otherMeasuredWindows: { observed: 0, unlabeled: 0, up: 0, down: 0, unchanged: 0 },
  meanCandidateSignedLogReturnBps: null,
});

/** Join separately archived labels after every confirmation decision has been issued. The
 * optional callback receives one audit row for every scheduled venue, including exclusions.
 * Counts represent overlapping UTC-grid observations per venue.
 */
export const evaluateAbsorptionResponses = ({
  decisions,
  labels,
  asOf,
  provenance,
  onObservation = undefined,
}) => {
  if (
    !Number.isSafeInteger(asOf) ||
    asOf <= 0 ||
    !['original-recording', 'synthetic-fixture'].includes(provenance)
  )
    throw new Error('Provide a valid evaluation cutoff and source provenance.');
  const policy = absorptionEvaluationPolicy;
  const endpoints = new Map();
  for (const label of labels) {
    if (label.horizonSeconds !== policy.horizonSeconds) continue;
    if (endpoints.has(label.decisionAt)) throw new Error('Duplicate forward label for decision.');
    endpoints.set(label.decisionAt, label);
  }
  const venues = Object.fromEntries(
    policy.venueIds.map((id) => [
      id,
      {
        scheduled: 0,
        issuedCandidates: 0,
        scoredCandidates: 0,
        unavailable: {},
        byFlowQuality: {},
      },
    ]),
  );
  const labelCoverage = { scheduled: decisions.length, scoredEndpoints: 0, unavailable: {} };
  for (const decision of decisions) {
    const label = endpoints.get(decision.decisionAt);
    if (!label) throw new Error('Missing forward label row for scheduled decision.');
    endpoints.delete(decision.decisionAt);
    const response = getResponse(decision, label, asOf, provenance);
    const forwardLogReturnBps = response.reason ? null : response.logReturn * 10_000;
    if (response.reason) increment(labelCoverage.unavailable, response.reason);
    else labelCoverage.scoredEndpoints++;
    for (const id of policy.venueIds) {
      const venue = venues[id];
      venue.scheduled++;
      const window = decision.windows[id];
      const evidence = window?.absorption;
      const flow = window?.flow;
      if (flow?.available && flow.quality !== (id === 'coinbase-btc-usd' ? 'verified' : 'observed'))
        throw new Error('Flow quality does not match the recorded venue.');
      if (
        evidence?.available &&
        (!flow?.available ||
          (evidence.quality != null && evidence.quality !== flow.quality) ||
          typeof evidence.candidate !== 'boolean' ||
          (evidence.candidate && !['bullish', 'bearish'].includes(evidence.direction)))
      )
        throw new Error(
          'An eligible absorption window requires measured flow and a valid decision.',
        );
      const pressureReason = evidence?.available
        ? null
        : (evidence?.reason ?? 'missing_pressure_window');
      const direction = evidence?.available && evidence.candidate ? evidence.direction : null;
      const bias = direction === 'bullish' ? 1 : -1;
      const signedLogReturnBps =
        direction && forwardLogReturnBps !== null ? bias * forwardLogReturnBps : null;
      onObservation?.({
        decisionAt: decision.decisionAt,
        snapshotId: decision.snapshotId,
        venueId: id,
        windowStartAt: window?.startAt ?? null,
        windowEndAt: window?.endAt ?? null,
        status: !evidence?.available ? 'unavailable' : direction ? 'candidate' : 'noncandidate',
        direction,
        pressureReason,
        flowQuality: flow?.available ? flow.quality : null,
        signedBtc: flow?.available ? (flow.signedBtc ?? null) : null,
        imbalance: flow?.available ? (flow.imbalance ?? null) : null,
        halfImbalances: evidence?.available ? (evidence.halfImbalances ?? null) : null,
        venueChangeBps: window?.response?.available ? (window.response.changeBps ?? null) : null,
        dueAt: label.dueAt,
        revisionCutoff: label.revisionCutoff,
        anchor: describePrice(response.anchor),
        endpoint: describePrice(response.endpoint),
        labelReason: response.reason ?? null,
        forwardLogReturnBps,
        signedLogReturnBps,
      });
      if (!evidence?.available) {
        increment(venue.unavailable, pressureReason);
        continue;
      }
      const cohort = (venue.byFlowQuality[window.flow.quality] ??= createCohort());
      if (!evidence.candidate) {
        const other = cohort.otherMeasuredWindows;
        other.observed++;
        increment(
          other,
          response.reason
            ? 'unlabeled'
            : response.sign === 0
              ? 'unchanged'
              : response.sign > 0
                ? 'up'
                : 'down',
        );
        continue;
      }
      const counts = cohort.candidates;
      venue.issuedCandidates++;
      counts[evidence.direction]++;
      if (response.reason) {
        counts.unlabeled++;
        continue;
      }
      venue.scoredCandidates++;
      const oriented = response.sign * bias;
      increment(
        counts,
        oriented === 0 ? 'unchanged' : oriented > 0 ? 'withDirection' : 'againstDirection',
      );
      const scored = counts.withDirection + counts.againstDirection + counts.unchanged;
      const previous = cohort.meanCandidateSignedLogReturnBps ?? 0;
      cohort.meanCandidateSignedLogReturnBps = previous + (signedLogReturnBps - previous) / scored;
    }
  }
  if (endpoints.size) throw new Error('Forward label has no matching decision.');
  return { policy, labelCoverage, venues };
};
