import { useEffect, useRef } from 'react';
import useRoundRequest from './useRoundRequest';
import {
  observeCurrentOpeningRound,
  readOpeningRound,
} from '@/services/research/openingRound/openingRound.client.service';
import { getOpeningRound, nextRoundLeadMs, openingGraceMs } from '../utils/roundSchedule.utils';

const progress = {
  'awaiting-opening': 1,
  'unrecorded-opening': 2,
  'missed-opening': 3,
  'awaiting-reference': 4,
  'missing-reference': 5,
  issued: 6,
};

// A delayed read can report an earlier state than a successful observation.
const mostComplete = (first, second) => {
  if (!first || !second) return first ?? second;
  const addsReference = first.decision && !first.decision.reference && second.decision?.reference;
  const primary =
    addsReference || progress[second.status] > progress[first.status] ? second : first;
  // An immutable V3 prediction can arrive before the separate V2 skip or
  // reference record. Preserve it regardless of which request finishes first.
  const forecast = first.probabilistic?.direction
    ? first.probabilistic
    : (second.probabilistic ?? first.probabilistic);
  // The opening stays frozen while the recorder appends later experiments.
  const contextual = first.contextual ?? second.contextual;
  const contextualCheckpoints =
    (second.contextualCheckpoints?.length ?? 0) > (first.contextualCheckpoints?.length ?? 0)
      ? second.contextualCheckpoints
      : first.contextualCheckpoints;
  return forecast === primary.probabilistic &&
    contextual === primary.contextual &&
    contextualCheckpoints === primary.contextualCheckpoints
    ? primary
    : { ...primary, probabilistic: forecast, contextual, contextualCheckpoints };
};

const checkOpening = (request) => async (startsAt, signal) => {
  const record = await request(startsAt, signal);
  if (
    !record ||
    !Object.hasOwn(progress, record.status) ||
    (record.status === 'issued' && !['UP', 'DOWN', 'PASS'].includes(record.decision?.side))
  )
    throw new Error('Invalid opening record.');
  return record;
};
const observeOpening = checkOpening(observeCurrentOpeningRound);
const readOpening = checkOpening(readOpeningRound);

const useOpeningRound = (now, selectedStart) => {
  const active = getOpeningRound(now);
  const startsAt = selectedStart ?? active?.startsAt;
  const lastMinute = active && active.expiresAt - now <= nextRoundLeadMs;
  const nearOpen = lastMinute || (active && now - active.startsAt <= openingGraceMs);
  const tick = Math.floor(now / (nearOpen ? 1000 : 10_000));
  const observed = useRoundRequest(active?.startsAt, tick, observeOpening, mostComplete);

  // A future market need not be listed yet. Its UTC schedule already identifies its record.
  const nextStart = lastMinute ? active.expiresAt : null;
  const preview = useRoundRequest(nextStart, tick, readOpening, mostComplete);
  const readingPreview = nextStart != null && startsAt === nextStart;
  const selected = useRoundRequest(
    readingPreview ? null : startsAt,
    Math.floor(now / 30_000),
    readOpening,
    mostComplete,
  );
  const read = readingPreview ? preview : selected;
  const current = active?.startsAt === startsAt ? observed : null;
  const issuedPreview = useRef(null);
  useEffect(() => {
    if (
      preview?.record?.decision ||
      preview?.record?.probabilistic?.direction ||
      preview?.record?.contextual
    )
      issuedPreview.current = preview.record;
  }, [preview?.record]);
  const carried =
    issuedPreview.current?.round?.startsAt === startsAt ? issuedPreview.current : null;
  return {
    startsAt,
    record: mostComplete(mostComplete(current?.record, read?.record), carried),
    captureFailed: Boolean((readingPreview ? observed : current)?.failed),
    unavailable: Boolean(read?.failed && !current?.record),
    upcoming:
      lastMinute && !readingPreview
        ? {
            startsAt: nextStart,
            record: preview?.record,
            captureFailed: Boolean(observed?.failed),
            unavailable: Boolean(preview?.failed),
          }
        : null,
  };
};

export default useOpeningRound;
