import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildChartAnnotationSet } from '../../../ChartAnnotations/utils/chartAnnotationContract.utils';
import ChartRoundSelector from '../../components/ChartRoundSelector';
import useRoundChartHistory from '../../hooks/useRoundChartHistory';
import { getOpeningRound, openingRoundDurationMs } from '../../utils/roundSchedule.utils';

const start = Date.UTC(2026, 11, 2, 16, 0);
const series = {
  sourceId: 'coinbase-btc-usd',
  instrument: 'BTC-USD',
  currency: 'USD',
  construction: 'native-minutes',
};
const mark = (kind, time, round) => ({
  kind,
  entityId: kind,
  label: kind,
  explanation: kind,
  state: 'issued',
  detectedAt: time,
  availableAt: time,
  basis: 'observed',
  links: { roundKey: round.key },
  geometry: { type: 'time-marker', points: [{ time }] },
});
const page = ({
  startsAt = start,
  asOf = start + 5_000,
  kinds = ['opening-thesis'],
  nextCursor = null,
  missing = false,
} = {}) => {
  const round = getOpeningRound(startsAt);
  return {
    ...buildChartAnnotationSet({
      scope: 'round-history',
      asOf,
      series: missing ? null : series,
      provenance: missing ? null : 'original-recording',
      reason: missing ? 'matching_round_opening_unavailable' : null,
      groups: { round: kinds.map((kind) => mark(kind, startsAt, round)) },
    }),
    round,
    nextCursor,
  };
};
const ok = (data) => ({ ok: true, json: () => Promise.resolve(data) });
const originalFetch = global.fetch;
beforeEach(() => {
  global.fetch = jest.fn();
});
afterEach(() => {
  global.fetch = originalFetch;
});

it('loads the whole round at one server cutoff and retries from the beginning after a failed page', async () => {
  const first = page({ nextCursor: '12' });
  const second = page({ kinds: ['opening-thesis', 'thesis-transition'] });
  global.fetch
    .mockResolvedValueOnce(ok(first))
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce(ok(first))
    .mockResolvedValueOnce(ok(second));
  const { result, rerender } = renderHook(useRoundChartHistory, {
    initialProps: { now: start + 1000, startsAt: null },
  });
  await waitFor(() => expect(result.current.status).toBe('error'));
  expect(result.current.snapshot).toBeNull();
  rerender({ now: start + 2000, startsAt: null });
  expect(global.fetch).toHaveBeenCalledTimes(2);
  act(() => result.current.refresh());
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.snapshot.annotations.map((row) => row.kind)).toEqual([
    'opening-thesis',
    'thesis-transition',
  ]);
  const requests = global.fetch.mock.calls;
  expect(requests.map(([url]) => url)).toEqual([
    '/api/research/round-annotations?startsAt=' + start,
    '/api/research/round-annotations?startsAt=' + start + '&asOf=' + first.asOf + '&after=12',
    '/api/research/round-annotations?startsAt=' + start,
    '/api/research/round-annotations?startsAt=' + start + '&asOf=' + first.asOf + '&after=12',
  ]);
  for (const [, options] of requests)
    expect(options).toMatchObject({ method: 'GET', credentials: 'same-origin', cache: 'no-store' });
});

it.each([
  ['cutoff', (second) => ({ ...second, asOf: second.asOf + 1 })],
  ['series', (second) => ({ ...second, series: { ...series, construction: 'spot-candles' } })],
  ['round', (second) => ({ ...second, round: getOpeningRound(start - 1) })],
  ['cursor', (second) => ({ ...second, nextCursor: '7' })],
  [
    'annotation origin',
    (second) => ({
      ...second,
      annotations: second.annotations.map((row) => ({ ...row, provenance: 'reconstructed' })),
    }),
  ],
])('rejects a changed %s on a continuation page', async (_field, change) => {
  global.fetch
    .mockResolvedValueOnce(ok(page({ nextCursor: '7' })))
    .mockResolvedValueOnce(ok(change(page())));
  const { result } = renderHook(useRoundChartHistory, {
    initialProps: { now: start, startsAt: null },
  });
  await waitFor(() => expect(result.current.status).toBe('error'));
  expect(result.current.snapshot).toBeNull();
});

it('clears the old round on a selection or rollover and discards a late superseded response', async () => {
  const historicalStart = start - openingRoundDurationMs;
  let finishHistorical;
  global.fetch
    .mockResolvedValueOnce(ok(page()))
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishHistorical = resolve;
      }),
    )
    .mockResolvedValueOnce(
      ok(
        page({
          startsAt: start + openingRoundDurationMs,
          asOf: start + openingRoundDurationMs,
          missing: true,
        }),
      ),
    );
  const { result, rerender } = renderHook(useRoundChartHistory, {
    initialProps: { now: start, startsAt: null },
  });
  await waitFor(() => expect(result.current.status).toBe('ready'));
  rerender({ now: start + 5000, startsAt: historicalStart });
  expect(result.current.status).toBe('loading');
  expect(result.current.snapshot).toBeNull();
  const signal = global.fetch.mock.calls[1][1].signal;
  rerender({ now: start + openingRoundDurationMs, startsAt: null });
  expect(signal.aborted).toBe(true);
  await waitFor(() => expect(result.current.status).toBe('missing'));
  await act(() => {
    finishHistorical(ok(page({ startsAt: historicalStart })));
    return Promise.resolve();
  });
  expect(result.current.snapshot.round.startsAt).toBe(start + openingRoundDurationMs);
  expect(result.current.snapshot.annotations).toEqual([]);
});

it('advances the live selection at the next UTC opening and refreshes an archived round only once per minute', async () => {
  global.fetch.mockImplementation((url) => {
    const startsAt = Number(new URL(url, 'http://localhost').searchParams.get('startsAt'));
    return Promise.resolve(ok(page({ startsAt, asOf: startsAt + 1000 })));
  });
  const opening = start + openingRoundDurationMs;
  const { result, rerender } = renderHook(useRoundChartHistory, {
    initialProps: { now: opening - 1000, startsAt: null },
  });
  await waitFor(() => expect(result.current.snapshot?.round.startsAt).toBe(start));
  rerender({ now: opening, startsAt: null });
  expect(result.current.status).toBe('loading');
  await waitFor(() => expect(result.current.snapshot?.round.startsAt).toBe(opening));
  rerender({ now: opening + 1000, startsAt: start });
  await waitFor(() => expect(result.current.snapshot?.round.startsAt).toBe(start));
  const before = global.fetch.mock.calls.length;
  rerender({ now: opening + 59_000, startsAt: start });
  expect(global.fetch).toHaveBeenCalledTimes(before);
  rerender({ now: opening + 60_000, startsAt: start });
  await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(before + 1));
});

it('lets the user search for a completed quarter hour, pin it across rollover and return to live', async () => {
  const user = userEvent.setup();
  const onChange = jest.fn();
  const now = new Date(2026, 11, 2, 16).getTime();
  const { rerender } = render(<ChartRoundSelector now={now} value={null} onChange={onChange} />);
  const selector = screen.getByRole('combobox', { name: 'Chart round (local time)' });
  const oldest = now - 12 * openingRoundDurationMs;
  const localTime = new Intl.DateTimeFormat(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  });
  const range = localTime.formatRange(oldest, oldest + openingRoundDurationMs);
  await user.click(selector);
  expect(screen.getAllByRole('option')).toHaveLength(13);
  await user.type(selector, range);
  const archived = screen.getByRole('option');
  await user.click(archived);
  expect(onChange).toHaveBeenCalledWith(oldest);
  rerender(
    <ChartRoundSelector now={now + openingRoundDurationMs} value={oldest} onChange={onChange} />,
  );
  expect(screen.getByText((text) => text.endsWith(range.replace(/\s+/g, ' ')))).toBeVisible();
  await user.type(selector, 'live');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.keyboard('{Enter}');
  expect(onChange).toHaveBeenLastCalledWith(null);
});
