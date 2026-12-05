import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PriceChart from '../../PriceChart';

// Stand in for ECharts' SVG hit testing. The real chart supplies the plotted
// series and their data; a geometry test separately verifies their SVG output.
jest.mock('echarts-for-react/lib/core', () => ({
  __esModule: true,
  default: ({ option, onEvents }) => (
    <svg>
      {option.series
        .filter((series) => series.data?.[0]?.annotationId)
        .map((series) => {
          const dispatch = (name) =>
            onEvents[name]?.(
              {
                seriesId: series.id,
                data: series.data[0],
                event: { offsetX: 100, offsetY: 50 },
              },
              { getWidth: () => 800, getHeight: () => 400 },
            );
          return (
            <path
              key={series.id}
              aria-label={series.name}
              onMouseOver={() => dispatch('mouseover')}
              onMouseOut={() => dispatch('mouseout')}
              onClick={() => dispatch('click')}
            />
          );
        })}
    </svg>
  ),
}));

const now = Date.UTC(2026, 11, 1, 18);
const minute = 60_000;
const zone = {
  id: 'support-1',
  entityId: 'support-1',
  kind: 'price-zone',
  family: 'structure',
  label: 'Support near $80,000',
  explanation: 'Buyers previously stepped in within this price range.',
  evidence: { currentRole: 'support' },
  basis: 'observed',
  state: 'confirmed',
  relevance: 'supporting',
  intervalSeconds: 60,
  detectedAt: now,
  availableAt: now,
  series: {
    sourceId: 'coinbase-btc-usd',
    instrument: 'BTC-USD',
    construction: 'native-minutes',
    currency: 'USD',
  },
  geometry: {
    type: 'band',
    panel: 'price',
    points: [
      { time: now - 5 * minute, lower: 79_970, upper: 80_005 },
      { time: now, lower: 79_970, upper: 80_005 },
    ],
  },
};

it('explains a hovered marking, pins it on click and closes it from the preview', async () => {
  render(<PriceChart now={now} marketRows={[zone]} />);
  const marking = screen.getByLabelText(zone.label);
  const controls = within(screen.getByRole('region', { name: 'Chart markings' }));
  const preview = () => screen.queryByLabelText('Chart marking preview');
  expect(preview()).toBeNull();
  fireEvent.mouseOver(marking);
  expect(preview()).toHaveTextContent(zone.explanation);
  expect(preview()).toHaveTextContent(zone.label);
  expect(controls.getByText('Inspect a marking…')).toBeVisible();
  fireEvent.mouseOut(marking);
  await waitFor(() => expect(preview()).toBeNull());

  fireEvent.click(marking);
  fireEvent.mouseOut(marking);
  expect(controls.getByText(/^Support near \$80,000 ·/)).toBeVisible();
  expect(preview()).toHaveTextContent(zone.explanation);
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(within(preview()).getByRole('button', { name: 'Marking details' }));
  const details = screen.getByRole('region', { name: 'Selected chart marking' });
  expect(within(details).getByText(zone.explanation)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close marking details' }));
  expect(controls.getByText(/^Support near \$80,000 ·/)).toBeVisible();
  fireEvent.click(within(preview()).getByRole('button', { name: /close|dismiss/i }));
  expect(preview()).toBeNull();
  expect(controls.getByText('Inspect a marking…')).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Selected chart marking' })).toBeNull();
});

it('shows contested-zone evidence on hover and opens the same evidence from the keyboard', async () => {
  const user = userEvent.setup();
  const contested = {
    ...zone,
    label: 'Contested zone',
    state: 'contested',
    explanation: 'Both buyers and sellers rejected this level.',
    evidence: {
      classification: 'contested',
      currentRole: null,
      confirmationStatus: 'confirmed',
      strength: { score: 62, independentTouches: 3, components: { reaction: 12, violations: -4 } },
    },
  };
  render(<PriceChart now={now} marketRows={[contested]} />);
  fireEvent.mouseOver(screen.getByLabelText(contested.label));
  const preview = screen.getByLabelText('Chart marking preview');
  for (const text of [
    contested.label,
    '$79,970.00 – $80,005.00',
    'confirmed',
    '62/100',
    'Independent touches',
    '3',
    'reaction size +12',
    'violations -4',
    contested.explanation,
  ]) {
    expect(preview).toHaveTextContent(text);
  }
  const picker = screen.getByRole('combobox', { name: 'Inspect a chart marking' });
  await user.type(picker, 'contested');
  await user.keyboard('{Enter}');
  await user.click(
    within(screen.getByRole('region', { name: 'Chart markings' })).getByRole('button', {
      name: 'Marking details',
    }),
  );
  const details = screen.getByRole('dialog', { name: 'Contested zone' });
  expect(details).toHaveTextContent('reaction size +12');
  expect(details).toHaveTextContent('violations -4');
});

it('shows the confirmed level in focused view and every eligible level in detailed view', async () => {
  const user = userEvent.setup();
  const makeSupport = (id, status, score, offset) => ({
    ...zone,
    id,
    label: id,
    evidence: { classification: 'support', confirmationStatus: status, strength: { score } },
    geometry: {
      ...zone.geometry,
      points: zone.geometry.points.map(({ time, lower, upper }) => ({
        time,
        lower: lower + offset,
        upper: upper + offset,
      })),
    },
  });
  const older = makeSupport('Confirmed lower support', 'confirmed', 70, -100);
  const recent = makeSupport('Provisional upper support', 'provisional', 36, 0);
  render(<PriceChart now={now} marketRows={[recent, older]} />);
  expect(screen.getByLabelText(older.label)).toBeInTheDocument();
  expect(screen.queryByLabelText(recent.label)).toBeNull();
  await user.type(screen.getByRole('combobox', { name: 'Marking detail' }), 'detailed');
  await user.click(screen.getByRole('option', { name: 'Detailed' }));
  expect(screen.getByLabelText(older.label)).toBeInTheDocument();
  expect(screen.getByLabelText(recent.label)).toBeInTheDocument();
});

it('closes overlay settings before the pinned preview when a touch selection releases focus', async () => {
  const user = userEvent.setup();
  render(<PriceChart now={now} marketRows={[zone]} />);
  await user.click(screen.getByLabelText(zone.label));
  await user.click(screen.getByRole('button', { name: 'Overlay settings' }));
  const dialog = screen.getByRole('dialog', { name: 'Overlay settings' });
  const timeframe = within(dialog).getByRole('combobox', { name: 'Evidence timeframe' });
  await user.type(timeframe, 'all');
  await user.click(within(dialog).getByRole('option', { name: 'All timeframes' }));
  // Touch selection dismisses the on-screen keyboard and releases input focus.
  timeframe.blur();
  expect(document.body).toHaveFocus();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
  expect(screen.getByLabelText('Chart marking preview')).toHaveTextContent(zone.explanation);
});

it('leaves pointer input to the active drawing tool', () => {
  render(<PriceChart now={now} marketRows={[zone]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Chart tools' }));
  fireEvent.click(screen.getByRole('button', { name: 'Draw trend line' }));
  expect(screen.getByText('Click two points for a trend line.')).toBeVisible();
  const marking = screen.getByLabelText(zone.label);
  fireEvent.mouseOver(marking);
  fireEvent.click(marking);
  expect(screen.queryByLabelText('Chart marking preview')).toBeNull();
  expect(screen.queryByRole('region', { name: 'Selected chart marking' })).toBeNull();
});

it('keeps the main path visible and lets the reader reveal an alternative from the picker or the detail control', async () => {
  const user = userEvent.setup();
  const buildPath = (id, label, relevance, endPrice) => ({
    ...zone,
    id,
    entityId: id,
    kind: 'forecast-path',
    family: 'forecast',
    state: 'issued',
    basis: 'projected',
    relevance,
    label,
    explanation: 'The forecast traces a possible route to this price.',
    evidence: {},
    geometry: {
      panel: 'price',
      type: 'polyline',
      points: [
        { time: now, price: 80_005 },
        { time: now + 5 * minute, price: endPrice },
      ],
    },
  });
  const primary = buildPath('main-path', 'Primary price path', 'primary', 80_100);
  const alternative = buildPath('alt-path', 'Alternative price path', 'alternative', 79_990);
  render(<PriceChart now={now} marketRows={[zone, primary, alternative]} />);
  const mode = screen.getByRole('combobox', { name: 'Marking detail' });
  const picker = screen.getByRole('combobox', { name: 'Inspect a chart marking' });
  expect(screen.getByText('Focused')).toBeVisible();
  expect(screen.getByLabelText(primary.label)).toBeInTheDocument();
  expect(screen.queryByLabelText(alternative.label)).toBeNull();
  await user.type(picker, 'alternative');
  expect(screen.getByRole('option', { name: /Alternative price path/ })).toBeVisible();
  expect(screen.queryByRole('option', { name: /Primary price path/ })).toBeNull();
  await user.keyboard('{Enter}');
  expect(screen.getByLabelText(alternative.label)).toBeInTheDocument();
  expect(screen.getByLabelText('Chart marking preview')).toHaveTextContent(alternative.explanation);
  await user.click(picker);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).toBeNull();
  expect(screen.getByLabelText('Chart marking preview')).toBeVisible();
  await user.keyboard('{Escape}');
  expect(picker).toHaveFocus();
  expect(screen.getByText('Inspect a marking…')).toBeVisible();
  expect(screen.queryByLabelText(alternative.label)).toBeNull();
  await user.type(mode, 'det');
  await user.click(screen.getByRole('option', { name: 'Detailed' }));
  expect(screen.getByLabelText(primary.label)).toBeInTheDocument();
  expect(screen.getByLabelText(alternative.label)).toBeInTheDocument();
});
