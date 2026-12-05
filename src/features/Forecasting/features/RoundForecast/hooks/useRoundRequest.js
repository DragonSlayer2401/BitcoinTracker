import { useEffect, useRef, useState } from 'react';
import { getOpeningRound } from '../utils/roundSchedule.utils';

// An active observation and a selected-round read have independent lifetimes.
// Keep a response only when it belongs to the requested schedule.
const useRoundRequest = (startsAt, tick, request, keepRecord, isAvailableAt) => {
  const [result, setResult] = useState(null);
  const pending = useRef(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      pending.current = null;
    },
    [startsAt],
  );
  useEffect(() => {
    if (startsAt == null || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const finish = (record, failed) => {
      if (pending.current !== controller) return;
      pending.current = null;
      const receivedAt = Date.now();
      if (record && isAvailableAt && !isAvailableAt(record, receivedAt)) {
        record = null;
        failed = true;
      }
      setResult((previous) => ({
        startsAt,
        record: keepRecord(previous?.startsAt === startsAt ? previous.record : null, record),
        receivedAt,
        failed,
      }));
    };
    const timeout = setTimeout(() => {
      controller.abort();
      finish(null, true);
    }, 15_000);
    const update = async () => {
      let record = null;
      let failed = true;
      try {
        const received = await request(startsAt, controller.signal);
        const round = getOpeningRound(startsAt);
        if (received === null) failed = false;
        else if (
          received?.round?.startsAt === startsAt &&
          received.round.key === round?.key &&
          received.round.expiresAt === round?.expiresAt
        ) {
          record = received;
          failed = false;
        }
      } catch {
        // Retry on the next poll. Preserve the last matching record and its cutoff.
      } finally {
        clearTimeout(timeout);
        finish(record, failed);
      }
    };
    void update();
  }, [startsAt, tick, request, keepRecord, isAvailableAt]);
  return result?.startsAt === startsAt ? result : null;
};

export default useRoundRequest;
