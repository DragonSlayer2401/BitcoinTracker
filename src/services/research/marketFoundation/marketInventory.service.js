const dayMs = 86_400_000;
export const isMarketTime = (value) => Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;

/** Counts are stored occurrences. Repeated observations in overlapping archives remain visible. */
export const createMarketInventory = () => {
  const rows = new Map();
  const slotCoverage = new Map();
  const record = ({
    origin,
    sourceId,
    kind,
    interval = 'event',
    receiptKind = 'unknown',
    status = 'observed',
    reason = null,
    eventAt = null,
    receivedAt = null,
    count = 1,
  }) => {
    const at = isMarketTime(eventAt) ? eventAt : receivedAt;
    const day = isMarketTime(at) ? Math.floor(at / dayMs) : null;
    const key = [origin, sourceId, kind, interval, day, receiptKind, status, reason].join('|');
    if (!rows.has(key))
      rows.set(key, {
        origin,
        sourceId,
        kind,
        interval,
        utcDate: day === null ? null : new Date(day * dayMs).toISOString().slice(0, 10),
        receiptKind,
        status,
        reason,
        count: 0,
        firstEventAt: null,
        lastEventAt: null,
        firstReceivedAt: null,
        lastReceivedAt: null,
      });
    const row = rows.get(key);
    row.count += count;
    if (isMarketTime(eventAt)) {
      row.firstEventAt = Math.min(row.firstEventAt ?? eventAt, eventAt);
      row.lastEventAt = Math.max(row.lastEventAt ?? eventAt, eventAt);
      const duration = interval === '1s' ? 1000 : interval === '1m' ? 60000 : null;
      if (status === 'observed' && duration && eventAt % duration === 0) {
        if (!slotCoverage.has(row))
          slotCoverage.set(row, { duration, slots: new Uint8Array(dayMs / duration), distinct: 0 });
        const coverage = slotCoverage.get(row),
          slot = (eventAt % dayMs) / duration;
        if (!coverage.slots[slot]) {
          coverage.slots[slot] = 1;
          coverage.distinct++;
        }
      }
    }
    if (isMarketTime(receivedAt)) {
      row.firstReceivedAt = Math.min(row.firstReceivedAt ?? receivedAt, receivedAt);
      row.lastReceivedAt = Math.max(row.lastReceivedAt ?? receivedAt, receivedAt);
    }
  };
  return {
    record,
    getRows: () =>
      [...rows.entries()]
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, row]) => {
          const coverage = slotCoverage.get(row);
          if (!coverage) return row;
          const expected = (row.lastEventAt - row.firstEventAt) / coverage.duration + 1;
          return {
            ...row,
            distinctSourceSlots: coverage.distinct,
            unobservedInteriorSlots: expected - coverage.distinct,
          };
        }),
  };
};
