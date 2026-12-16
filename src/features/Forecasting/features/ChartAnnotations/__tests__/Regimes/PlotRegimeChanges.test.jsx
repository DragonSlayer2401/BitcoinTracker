import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getInstanceByDom } from 'echarts/core';
import PriceChart from '@/features/MarketData/features/PriceChart/PriceChart';
import { createRegimeChartAnnotations } from '../../utils/regimeChartAnnotations.utils';

const cutoff = Date.UTC(2026, 11, 14, 12);
const at = (minutes) => cutoff + minutes * 60_000;
const transition = (minutes, from, to) => ({
  endAt: at(minutes),
  availableAt: at(minutes) + 1000,
  price: 80_050,
  from,
  to,
  reason: 'Price reversed repeatedly.',
});
const level = (minutes, price, side = 'bullish') => ({
  endAt: at(minutes),
  availableAt: at(minutes) + 1000,
  price,
  side,
});
const changes = {
  cutoff,
  transitions: [
    transition(-12, 'Range', 'Choppy market'),
    transition(-5, 'Choppy market', 'Transition'),
    transition(0, 'Transition', 'Bullish trend'),
  ],
  levels: [
    level(-9, 80_000),
    level(-8, 80_020),
    level(-6, 80_030),
    level(-5, 80_080, 'bearish'),
    level(-4, 80_080, 'bearish'),
    level(0, 80_125, 'bearish'),
  ],
};

afterEach(() => jest.restoreAllMocks());

it('draws only the most recent available change by default and lets the user swap in Supertrend', async () => {
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const { annotations } = createRegimeChartAnnotations(changes);
  const { rerender } = render(<PriceChart now={cutoff} />);
  rerender(<PriceChart now={cutoff} marketRows={annotations} />);
  const plot = screen.getByRole('img').firstElementChild;
  await waitFor(() => expect(plot.querySelector('svg text')).toBeInTheDocument());
  const names = () =>
    getInstanceByDom(plot)
      .getOption()
      .series.filter((series) => series?.id?.startsWith('engine:'))
      .map((series) => series.name);
  expect(names()).toEqual(['Regime change · Choppy market → Transition']);
  expect(screen.getByText('Regime change')).toBeVisible();
  fireEvent.click(screen.getByText('Overlay settings'));
  fireEvent.click(screen.getByLabelText('Supertrend (300, 2) levels'));
  fireEvent.click(screen.getByLabelText('Market regime changes'));
  fireEvent.click(screen.getByRole('button', { name: 'Close overlay settings' }));
  await waitFor(() =>
    expect(names().sort()).toEqual([
      'Supertrend (300, 2) · bearish',
      'Supertrend (300, 2) · bullish',
      'Supertrend (300, 2) · bullish',
    ]),
  );
  expect(screen.getByText('Supertrend (300, 2) · 1m')).toBeVisible();
  rerender(<PriceChart reviewing now={cutoff} />);
  fireEvent.click(screen.getByText('Overlay settings'));
  expect(screen.queryByLabelText('Market regime changes')).toBeNull();
  expect(screen.queryByLabelText('Supertrend (300, 2) levels')).toBeNull();
});

it('steps the line only on closed minutes without connecting gaps or changes in direction', () => {
  const { annotations } = createRegimeChartAnnotations(changes);
  expect(annotations.filter((row) => row.kind === 'regime-transition')).toHaveLength(2);
  const levels = annotations.filter((row) => row.kind === 'supertrend-level');
  expect(levels).toHaveLength(3);
  expect(levels.map((row) => row.geometry.points)).toEqual(
    expect.arrayContaining([
      [
        { time: at(-9), price: 80_000 },
        { time: at(-8), price: 80_000 },
        { time: at(-8), price: 80_020 },
      ],
      [{ time: at(-6), price: 80_030 }],
      [
        { time: at(-5), price: 80_080 },
        { time: at(-4), price: 80_080 },
      ],
    ]),
  );
});
