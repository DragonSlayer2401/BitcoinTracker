import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getInstanceByDom } from 'echarts/core';
import PriceChart from '@/features/MarketData/features/PriceChart/PriceChart';
import { getOpeningRound } from '../../../RoundForecast/utils/roundSchedule.utils';
import { createContextualChartAnnotations } from '../../utils/contextualChartAnnotations.utils';

const start = Date.UTC(2026, 11, 16, 12);
const round = getOpeningRound(start);
const at = (minutes) => start + minutes * 60_000;
const decisionAt = at(-1);
const issuedAt = decisionAt + 60;
const legs = [
  { startAt: at(-10), endAt: at(-7), from: 50000, to: 50045, kind: 'impulse', confirmedAt: at(-6) },
  {
    startAt: at(-7),
    endAt: at(-5),
    from: 50045,
    to: 50037,
    kind: 'correction',
    confirmedAt: at(-4),
  },
  { startAt: at(-5), endAt: at(-3), from: 50037, to: 50051, kind: 'impulse', confirmedAt: at(-2) },
  { startAt: at(-3), endAt: at(-1), from: 50051, to: 50035, kind: 'correction', confirmedAt: null },
  { startAt: at(-1), endAt: at(1), from: 50035, to: 50200, kind: 'impulse', confirmedAt: at(2) },
];
const record = {
  round,
  contextual: {
    provenance: 'prospective',
    startsAt: start,
    price: 50035,
    decisionAt,
    issuedAt,
    expiresAt: round.expiresAt,
    checkpoint: 'T-60',
    technical: {
      trend: { legs, direction: 1, stage: 'developing_reversal' },
      momentum: { divergence: true },
      structure: { state: 'developing_failure', protectedLevel: 50037 },
      resistance: {
        level: 50050,
        contacts: [{ at: at(-3), price: 50051 }],
        breakout: { state: 'failed', returnAt: at(-2) },
      },
    },
    hypotheses: {
      bullish: { objective: 50062, invalidation: 50012, scenario: 'Recovery through resistance.' },
      bearish: { objective: 49980, invalidation: 50059, scenario: 'Move below support.' },
    },
    analogs: { count: 74, settlementRange: [49987, 50102] },
  },
};

afterEach(() => jest.restoreAllMocks());

it('uses the issuance clock and suppresses future geometry and expired snapshots', () => {
  expect(createContextualChartAnnotations(record, issuedAt - 1)).toBeNull();
  expect(createContextualChartAnnotations(record, round.expiresAt)).toBeNull();
  expect(
    createContextualChartAnnotations(
      {
        ...record,
        contextual: { ...record.contextual, provenance: 'reconstructed' },
      },
      start,
    ),
  ).toBeNull();
  const { annotations } = createContextualChartAnnotations(record, at(1));
  expect(annotations.filter((row) => row.kind === 'trend-impulse')).toHaveLength(2);
  expect(annotations.every((row) => row.availableAt === issuedAt)).toBe(true);
  for (const row of annotations) {
    const end = row.basis === 'observed' ? decisionAt : round.expiresAt;
    expect(row.geometry.points.every((point) => point.time <= end)).toBe(true);
  }
});

it('opts into independent context overlays without hiding the opposite scenario in focused mode', async () => {
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const { annotations } = createContextualChartAnnotations(record, start);
  render(<PriceChart now={start} marketRows={annotations} />);
  fireEvent.click(screen.getByText('Overlay settings'));
  const settings = within(screen.getByRole('group', { name: 'Opening context' }));
  const switches = settings.getAllByRole('checkbox');
  expect(switches).toHaveLength(12);
  for (const box of switches) {
    expect(box).not.toBeChecked();
    fireEvent.click(box);
  }
  const plot = screen.getByRole('img', { hidden: true }).firstElementChild;
  const names = () =>
    getInstanceByDom(plot)
      ?.getOption()
      ?.series.filter((series) => series?.id?.startsWith('engine:'))
      .map((series) => series.name);
  await waitFor(() => expect(names()?.sort()).toEqual(annotations.map((row) => row.label).sort()));
  fireEvent.click(settings.getByLabelText('Bearish scenario'));
  fireEvent.click(screen.getByRole('button', { name: 'Close overlay settings' }));
  await waitFor(() => expect(names()).not.toContain('Bearish scenario'));
  expect(names()).toEqual(
    expect.arrayContaining(['Bullish scenario', 'Failed breakout', 'Expected closing range']),
  );
  expect(screen.getByText('Selected round · experimental opening context')).toBeVisible();
});
