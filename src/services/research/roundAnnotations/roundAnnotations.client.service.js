import { matchesAnnotationSeries } from '@/features/Forecasting/features/ChartAnnotations/utils/chartAnnotationContract.utils';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  compareText,
  isMarketTime,
} from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';

const matchesPage = (page, round, first) => {
  if (
    page?.schemaVersion !== 'chart-annotations-v1' ||
    page.scope !== 'round-history' ||
    page.round?.key !== round.key ||
    page.round.startsAt !== round.startsAt ||
    page.round.expiresAt !== round.expiresAt ||
    !isMarketTime(page.asOf) ||
    !Array.isArray(page.annotations) ||
    (first && (page.asOf !== first.asOf || page.status !== first.status))
  )
    return false;
  if (page.status === 'unavailable')
    return page.series === null && page.provenance === null && page.annotations.length === 0;
  return (
    page.status === 'available' &&
    page.provenance === 'original-recording' &&
    matchesAnnotationSeries(page.series, first ? first.series : page.series) &&
    page.annotations.every(
      (row) =>
        row?.schemaVersion === 'chart-annotation-v1' &&
        typeof row.id === 'string' &&
        row.id.length > 0 &&
        row.family === 'round' &&
        row.links?.roundKey === round.key &&
        row.provenance === page.provenance &&
        matchesAnnotationSeries(row.series, page.series) &&
        isMarketTime(row.availableAt) &&
        row.availableAt <= page.asOf &&
        Array.isArray(row.geometry?.points) &&
        row.geometry.points.length > 0,
    )
  );
};

// The first read fixes the server cutoff for all later pages. Repeated opening
// marks have the same identity on every page of the round ledger.
export const readRoundChartHistory = async (startsAt, signal) => {
  const round = getOpeningRound(startsAt);
  if (!round || round.startsAt !== startsAt) throw new Error('Invalid chart round.');
  const params = new URLSearchParams({ startsAt: String(startsAt) });
  const rows = new Map();
  let first = null;
  let after = 0;
  while (true) {
    if (signal?.aborted) throw new Error('Round chart history request cancelled.');
    const response = await fetch('/api/research/round-annotations?' + params, {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    });
    if (!response.ok) throw new Error('Round chart history is unavailable.');
    const page = await response.json();
    if (!matchesPage(page, round, first)) throw new Error('Invalid round chart history.');
    first ??= page;
    for (const row of page.annotations) {
      const previous = rows.get(row.id);
      if (!previous || row.availableAt > previous.availableAt) rows.set(row.id, row);
    }
    if (page.nextCursor === null)
      return {
        ...first,
        nextCursor: null,
        annotations: [...rows.values()].sort((a, b) => compareText(a.id, b.id)),
      };
    const next = Number(page.nextCursor);
    if (
      typeof page.nextCursor !== 'string' ||
      String(next) !== page.nextCursor ||
      !Number.isSafeInteger(next) ||
      next <= after
    )
      throw new Error('Invalid round chart history cursor.');
    after = next;
    params.set('asOf', String(first.asOf));
    params.set('after', page.nextCursor);
  }
};
