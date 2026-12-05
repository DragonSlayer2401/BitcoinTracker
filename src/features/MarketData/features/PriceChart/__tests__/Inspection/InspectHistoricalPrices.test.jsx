import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getInstanceByDom } from 'echarts/core';
import { formatDateTime } from '@/utils/format.utils';
import { getCoinbaseChartData } from '../../utils/coinbaseChart.utils';
import PriceChart from '../../PriceChart';

const chartPrices = (samples, now) =>
  getCoinbaseChartData({
    now,
    candlesAvailableAt: now,
    candles: samples.map(({ time, price }) => ({
      time,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: 1,
    })),
  });

beforeEach(() => {
  // JSDOM has no layout or canvas. ECharts can measure SVG text with its built-in fallback.
  jest.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(800);
  jest.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(400);
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});
afterEach(() => jest.restoreAllMocks());

it('keeps the candle readout and crosshair working when the same price is inspected again', async () => {
  const now = Date.UTC(2026, 11, 1, 18);
  const samples = [
    { time: now - 30 * 60_000, price: 80_000 },
    { time: now - 15 * 60_000, price: 81_000 },
  ];
  const chartData = chartPrices(samples, now);
  const { rerender } = render(<PriceChart now={now} />);
  rerender(<PriceChart chartData={chartData} now={now} />);
  const plot = screen.getByRole('img').firstElementChild;
  await waitFor(() => expect(plot.querySelector('svg text')).toBeInTheDocument());
  const chart = getInstanceByDom(plot);
  const candle = chartData.candles[0];
  const [x, y] = chart.convertToPixel({ xAxisIndex: 0, yAxisIndex: 0 }, [
    candle.time,
    candle.close,
  ]);
  const slider = screen.getByRole('slider', { name: 'Inspect Coinbase BTC/USD candles' });
  fireEvent.mouseMove(plot.querySelector('svg'), { clientX: x, clientY: y });
  expect(slider).toHaveValue('0');
  expect(screen.getByRole('status', { name: /80,000/ })).toBeVisible();
  fireEvent.focus(slider);
  rerender(<PriceChart chartData={chartData} now={now + 1_000} />);
  expect(await within(plot).findByText(formatDateTime(candle.time))).toBeVisible();
  fireEvent.change(slider, { target: { value: '1' } });
  expect(screen.getByRole('status', { name: /81,000/ })).toBeVisible();
  const crosshairLabel = formatDateTime(chartData.candles[1].time);
  expect(await within(plot).findByText(crosshairLabel)).toBeVisible();
  fireEvent.blur(slider);
  await waitFor(() => expect(within(plot).queryByText(crosshairLabel)).toBeNull());
});

it('stops a drag at the latest candle despite a delayed feed and a future deadline', async () => {
  const now = Date.UTC(2026, 11, 1, 18);
  const minute = 60_000;
  const deadline = now + 10 * minute;
  const samples = Array.from({ length: 48 }, (_, index) => ({
    time: now - (59 - index) * minute,
    price: 80_000 + index,
  }));
  const chartData = chartPrices(samples, now);
  const { rerender } = render(<PriceChart now={now} />);
  rerender(<PriceChart now={now} chartData={chartData} deadline={deadline} />);
  const plot = screen.getByRole('img');
  await waitFor(() => expect(plot.querySelector('svg text')).toBeInTheDocument());
  const rangeLabel = (from, to) => `Visible range ${formatDateTime(from)} to ${formatDateTime(to)}`;
  const overview = rangeLabel(now - 60 * minute, deadline);
  expect(plot.getAttribute('aria-label')).toContain(overview);
  fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
  const earlier = screen.getByRole('button', { name: 'Pan earlier' });
  fireEvent.click(earlier);
  fireEvent.click(earlier);
  const chart = getInstanceByDom(plot.firstElementChild);
  const zoom = chart.getOption().dataZoom[0];
  const span = zoom.endValue - zoom.startValue;
  expect(span).toBeLessThan(deadline - (now - 60 * minute));
  const later = screen.getByRole('button', { name: 'Pan later' });
  expect(later).toBeEnabled();
  const svg = plot.querySelector('svg');
  fireEvent.mouseDown(svg, { button: 0, buttons: 1, clientX: 670, clientY: 55 });
  fireEvent.mouseMove(svg, { buttons: 1, clientX: 590, clientY: 55 });
  const nextTick = now + 1_000;
  rerender(<PriceChart now={nextTick} chartData={chartData} deadline={deadline} />);
  fireEvent.mouseMove(svg, { buttons: 1, clientX: 50, clientY: 55 });
  fireEvent.mouseUp(svg, { button: 0, clientX: 50, clientY: 55 });
  await waitFor(() => expect(later).toBeDisabled());
  const rightEdge = chartData.candles.at(-1).time + minute;
  const latestWindow = rangeLabel(rightEdge - span, rightEdge);
  expect(plot.getAttribute('aria-label')).toContain(latestWindow);
  fireEvent.mouseDown(svg, { button: 0, buttons: 1, clientX: 670, clientY: 55 });
  fireEvent.mouseMove(svg, { buttons: 1, clientX: 50, clientY: 55 });
  fireEvent.mouseUp(svg, { button: 0, clientX: 50, clientY: 55 });
  expect(plot.getAttribute('aria-label')).toContain(latestWindow);
  fireEvent.click(earlier);
  expect(later).toBeEnabled();
  fireEvent.click(later);
  expect(plot.getAttribute('aria-label')).toContain(latestWindow);
  expect(later).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Reset zoom' }));
  expect(plot.getAttribute('aria-label')).toContain(rangeLabel(nextTick - 60 * minute, deadline));
});
