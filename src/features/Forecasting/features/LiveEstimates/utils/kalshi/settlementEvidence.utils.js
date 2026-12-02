// @ts-check
import {
  isMarketTime,
  projectMarketObservation,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { normalizeKalshiReferenceDecimal } from '@/services/kalshi/ingestion/kalshiReference.utils';
import { parseDecimalUnits } from '@/utils/fixedPoint.utils';
import { verifySettlementRules } from './settlementRules.utils';

export { verifySettlementRules };

const validPrice = (value) => (parseDecimalUnits(value, 18) ?? 0n) > 0n;
const provenances = ['original-recording', 'synthetic-fixture'];

/** Keep the source decimal. An older snapshot may have stored only a binary float. */
const readReference = (input) => {
  if (input?.schemaVersion !== 'kalshi-reference-observation-v1') {
    if (
      input?.schemaVersion !== undefined ||
      input?.kind !== 'reference' ||
      input.sourceId !== 'cf-brti' ||
      !provenances.includes(input.provenance) ||
      !['per-message', 'batch', 'history-batch'].includes(input.receiptKind) ||
      !validPrice(input.price)
    )
      return null;
    const row = projectMarketObservation(input);
    if (!row) return null;
    return {
      observedAt: row.eventAt,
      value: normalizeKalshiReferenceDecimal(row.price),
      receivedAt: row.receivedAt,
      availableAt: row.availableAt,
      sourceAmendedAt: row.amendedAt,
      repeat: row.repeatOfPreviousValue,
      revisionId: JSON.stringify([row.recordingId, row.id]),
    };
  }
  const { sourceCalculatedAt: observedAt, sourceAmendedAt, receivedAt, revision } = input;
  if (
    input.source?.id !== 'cf-brti' ||
    input.source.kind !== 'official' ||
    input.source.via !== 'kalshi' ||
    input.indexId !== 'BRTI' ||
    input.priceUnit !== 'USD/BTC' ||
    input.timestampUnit !== 'unix-ms' ||
    !['kalshi-websocket', 'kalshi-rest-values', 'kalshi-rest-history'].includes(input.transport) ||
    (input.transport === 'kalshi-websocket'
      ? !Number.isSafeInteger(input.connectionId) || input.connectionId < 1
      : input.connectionId !== null) ||
    (input.provenance !== undefined && !provenances.includes(input.provenance)) ||
    !isMarketTime(observedAt) ||
    !isMarketTime(receivedAt) ||
    observedAt > receivedAt ||
    input.firstSeenAt !== receivedAt ||
    (input.availableAt !== undefined &&
      (!isMarketTime(input.availableAt) || input.availableAt < receivedAt)) ||
    input.canonicalSecond !== true ||
    observedAt % 1000 !== 0 ||
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    input.revisionId !== 'cf-brti:' + observedAt + ':' + revision ||
    input.supersedesRevisionId !==
      (revision === 1 ? null : 'cf-brti:' + observedAt + ':' + (revision - 1)) ||
    typeof input.repeatOfPreviousValue !== 'boolean' ||
    input.sourcePublishedAt !== null ||
    [input.providerReceivedAt, input.providerSentAt, input.responseServerAt, sourceAmendedAt].some(
      (clock) =>
        clock !== null && (!isMarketTime(clock) || clock < observedAt || clock > receivedAt),
    ) ||
    !validPrice(input.value) ||
    normalizeKalshiReferenceDecimal(input.rawValue) !== input.value
  )
    return null;
  return {
    observedAt,
    value: input.value,
    receivedAt,
    availableAt: input.availableAt ?? receivedAt,
    sourceAmendedAt,
    repeat: input.repeatOfPreviousValue,
    revisionId: input.revisionId,
  };
};

// Local revision counters can restart, so only amendTime orders different source values.
const resolveSlot = (candidates) => {
  let latestAmendment = -1;
  let selected = null;
  let conflict = false;
  for (const row of candidates) {
    const amendment = row.sourceAmendedAt ?? 0;
    if (amendment < latestAmendment) continue;
    if (amendment > latestAmendment) {
      selected = row;
      latestAmendment = amendment;
      conflict = false;
      continue;
    }
    if (row.value !== selected.value || row.repeat !== selected.repeat) conflict = true;
    // Identical evidence uses the earliest admissible receipt with a stable identity.
    if (
      row.availableAt < selected.availableAt ||
      (row.availableAt === selected.availableAt &&
        (row.receivedAt < selected.receivedAt ||
          (row.receivedAt === selected.receivedAt && row.revisionId < selected.revisionId)))
    )
      selected = row;
  }
  return { selected, conflict };
};

const groupReferenceObservations = ({
  observations,
  asOf,
  startAt,
  endAt,
  provenance,
  requireProvenance = false,
  expirationLimit = Infinity,
  ambiguousAfter = Infinity,
}) => {
  const observationsByTime = new Map();
  const ambiguousAmendments = new Set();
  const recordingRows = new Map();
  for (const input of observations) {
    const time = input?.sourceCalculatedAt ?? input?.eventAt;
    if (
      !isMarketTime(time) ||
      time < startAt ||
      time > endAt ||
      time > asOf ||
      input.receivedAt > asOf ||
      input.availableAt > asOf
    )
      continue;
    const isReference =
      (input.kind === 'reference' && input.sourceId === 'cf-brti') ||
      (input.schemaVersion === 'kalshi-reference-observation-v1' && input.source?.id === 'cf-brti');
    if (
      isReference &&
      input.provenance !== provenance &&
      (requireProvenance || provenances.includes(input.provenance))
    )
      return { reason: 'reference_provenance_mismatch' };
    const row = readReference(input);
    if (!row || row.observedAt !== time) continue;
    if (input.kind === 'reference') {
      // The immutable archive pointer identifies a single source observation.
      const content = JSON.stringify(row);
      const previous = recordingRows.get(row.revisionId);
      if (previous !== undefined && previous !== content)
        return { reason: 'conflicting_reference_record_identity' };
      recordingRows.set(row.revisionId, content);
    }
    if (row.sourceAmendedAt !== null && row.sourceAmendedAt > expirationLimit) continue;
    if (row.sourceAmendedAt > ambiguousAfter) {
      ambiguousAmendments.add(time);
      continue;
    }
    if (!observationsByTime.has(time)) observationsByTime.set(time, []);
    observationsByTime.get(time).push(row);
  }
  return { reason: null, observationsByTime, ambiguousAmendments };
};

/** Select exact recorded index revisions in an inclusive interval independently of a contract. */
export const selectRecordedBrtiObservations = ({ observations, asOf, startAt, endAt }) => {
  if (
    !Array.isArray(observations) ||
    ![asOf, startAt, endAt].every(isMarketTime) ||
    startAt > endAt
  )
    return { reason: 'invalid_reference_evidence', knownSlots: [] };
  const grouped = groupReferenceObservations({
    observations,
    asOf,
    startAt,
    endAt,
    provenance: 'original-recording',
    requireProvenance: true,
  });
  if (grouped.reason) return { reason: grouped.reason, knownSlots: [] };
  const knownSlots = [];
  for (const rows of grouped.observationsByTime.values()) {
    const { selected, conflict } = resolveSlot(rows);
    if (conflict) return { reason: 'conflicting_reference_observations', knownSlots: [] };
    if (!selected.repeat) {
      const { repeat: _repeat, ...slot } = selected;
      knownSlots.push(slot);
    }
  }
  knownSlots.sort((left, right) => left.observedAt - right.observedAt);
  return { reason: null, knownSlots };
};

/** Read only observations available at issue time. Every elapsed gap stays explicit. */
export const selectSettlementSlots = ({
  contract,
  asOf,
  observations = [],
  sourceAgencyStatus = 'unknown',
  provenance = 'original-recording',
  requireProvenance = false,
}) => {
  const evidence = {
    status: 'available',
    reason: null,
    knownSlots: [],
    missingTimes: [],
    futureTimes: [],
    conflictingTimes: [],
  };
  const unavailable = (reason) => ({ ...evidence, status: 'unavailable', reason });
  const rules = verifySettlementRules({ contract, asOf });
  if (rules.status !== 'verified') return unavailable(rules.reason);
  if (!Array.isArray(observations) || !provenances.includes(provenance))
    return unavailable('invalid_reference_evidence');
  if (sourceAgencyStatus === 'confirmed_outage')
    return unavailable('source_agency_outage_subject_to_contract_and_exchange_review');
  if (sourceAgencyStatus === 'under_review' || sourceAgencyStatus === 'indeterminate')
    return unavailable('awaiting_exchange_review');
  if (!['unknown', 'confirmed_available'].includes(sourceAgencyStatus))
    return unavailable('unknown_source_agency_status');

  const { closingWindow, timestamps } = contract.specification;
  const grouped = groupReferenceObservations({
    observations,
    asOf,
    startAt: closingWindow.startAt + 1,
    endAt: closingWindow.endAt,
    provenance,
    requireProvenance,
    expirationLimit: Math.min(
      rules.amendmentCutoffAt ?? timestamps.latestExpirationAt,
      timestamps.settledAt ?? timestamps.latestExpirationAt,
    ),
    ambiguousAfter: rules.amendmentCutoffAt === null ? closingWindow.endAt : Infinity,
  });
  if (grouped.reason) return unavailable(grouped.reason);
  const { observationsByTime, ambiguousAmendments } = grouped;
  for (let time = closingWindow.startAt + 1000; time <= closingWindow.endAt; time += 1000) {
    if (time > asOf) {
      evidence.futureTimes.push(time);
      continue;
    }
    const { selected, conflict } = resolveSlot(observationsByTime.get(time) ?? []);
    if (conflict || ambiguousAmendments.has(time)) evidence.conflictingTimes.push(time);
    if (!selected || conflict || selected.repeat || ambiguousAmendments.has(time)) {
      evidence.missingTimes.push(time);
      continue;
    }
    const { repeat: _repeat, ...slot } = selected;
    evidence.knownSlots.push(slot);
  }
  if (ambiguousAmendments.size) return unavailable('unverified_amendment_cutoff');
  if (evidence.conflictingTimes.length) return unavailable('conflicting_reference_observations');
  return evidence;
};
