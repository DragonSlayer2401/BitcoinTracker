import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ChartOverlayControls from '../../components/ChartOverlayControls';
import {
  defaultOverlayPreferences,
  getChartOverlayIntervals,
  getVisibleChartOverlays,
} from '../../utils/chartOverlaySelection.utils';

const startTime = Date.UTC(2026, 11, 1, 12);
const minute = 60_000;
const endTime = startTime + minute * 15;
const makeRow = (id, kind, fields = {}) => ({
  id,
  kind,
  entityId: id,
  groupId: id,
  family: 'structure',
  label: id,
  basis: 'observed',
  state: 'confirmed',
  relevance: 'context',
  detectedAt: startTime,
  availableAt: startTime,
  intervalSeconds: 60,
  geometry: { type: 'point', points: [{ time: startTime + minute, price: 80_000 }] },
  explanation: 'The detector recorded two equal highs.',
  ...fields,
});
const select = (fields) =>
  getVisibleChartOverlays({ startTime, endTime, candleMinutes: 1, ...fields });
const chosenIds = (fields) => select(fields).map((row) => row.id);

it('keeps recent swings bounded while reserving both level roles, priority evidence, and a selected swing', () => {
  const swings = Array.from({ length: 3000 }, (_, index) =>
    makeRow('swing' + index, 'swing-marker', {
      geometry: { type: 'point', points: [{ time: startTime + index * 250, price: 80_000 }] },
    }),
  );
  const marketRows = [
    ...swings,
    makeRow('upper', 'price-zone', { evidence: { currentRole: 'resistance' } }),
    makeRow('lower', 'price-zone', { evidence: { currentRole: 'support' } }),
    makeRow('primary lower', 'price-zone', {
      intervalSeconds: 300,
      relevance: 'supporting',
      evidence: { currentRole: 'support' },
    }),
  ];
  const ids = chosenIds({ marketRows });
  expect(ids).toHaveLength(5);
  expect(ids).toEqual(
    expect.arrayContaining(['swing2999', 'swing2998', 'swing2997', 'upper', 'primary lower']),
  );
  expect(chosenIds({ marketRows, selectedId: 'swing0' })).toContain('swing0');
  expect(chosenIds({ marketRows, preferences: { timeframe: '60' } })).toContain('lower');
  expect(getChartOverlayIntervals(marketRows, [])).toEqual([60, 300]);
});

it('shows the original call and warning, skips archived trading markers, and bounds future marks', () => {
  const path = (id, at, availableAt) =>
    makeRow(id, 'forecast-endpoint', {
      family: 'forecast',
      basis: 'projected',
      availableAt,
      geometry: { type: 'point', points: [{ time: at, price: 83_000 }] },
    });
  const marketRows = [
    path('issued', endTime + minute, endTime),
    path('future evidence', endTime + minute, endTime + minute),
    path('weekly horizon', endTime + 7 * 86400_000, endTime),
  ];
  const event = (id, kind, at) =>
    makeRow(id, kind, {
      family: 'round',
      intervalSeconds: null,
      detectedAt: at,
      availableAt: at,
      geometry: { type: 'time-marker', points: [{ time: at }] },
    });
  const roundRows = [
    event('call', 'round-opening', startTime - minute),
    event('warning', 'thesis-transition', startTime),
    event('legacy sale', 'exit-recommendation', startTime),
    event('official result', 'official-settlement', endTime + minute),
  ];
  expect(chosenIds({ marketRows, roundRows }).sort()).toEqual(['call', 'issued', 'warning']);
  expect(
    chosenIds({ roundRows, asOf: endTime + minute, preferences: { timeframe: '300' } }).sort(),
  ).toEqual(['call', 'official result', 'warning']);
});

it('matches the indicator panel to its exact bar duration and keeps price evidence when the pane is hidden', () => {
  const divergence = (id, panel, intervalSeconds) =>
    makeRow(id, 'divergence-line', {
      family: 'pattern',
      intervalSeconds,
      geometry: {
        panel,
        type: 'line',
        points: [
          { time: startTime, value: 10 },
          { time: endTime, value: 20 },
        ],
      },
    });
  const marketRows = [
    divergence('price', 'price', 60),
    divergence('matching RSI', 'rsi', 60),
    divergence('other RSI', 'rsi', 300),
  ];
  expect(chosenIds({ marketRows })).toEqual(['price']);
  expect(chosenIds({ marketRows, showRsi: true }).sort()).toEqual(['matching RSI', 'price']);
  expect(chosenIds({ marketRows, showRsi: true, candleMinutes: 5 }).sort()).toEqual([
    'other RSI',
    'price',
  ]);
});

const formation = makeRow('Double top pivots', 'pattern-anchors', {
  family: 'pattern',
  direction: 'bearish',
  relevance: 'primary',
  state: 'formed',
  evidence: {
    supporting: ['equal-highs'],
    contradicting: ['rising-volume'],
    reliability: 'unvalidated',
    anchors: [{ id: 'high', time: startTime, kind: 'high', price: 80_010 }],
    pivots: [{ id: 'high', role: 'first extreme', status: 'confirmed' }],
  },
  invalidation: 'A close above the upper edge opposes the formation.',
});
const marketRows = [
  formation,
  makeRow('neckline', 'pattern-boundary', {
    ...formation,
    id: 'neckline',
    kind: 'pattern-boundary',
    part: 'lower',
    label: 'Double top neckline',
    evidence: { breakoutDirection: 'bearish', confirmsOnEligibleCross: true },
  }),
  makeRow('objective', 'price-objective', {
    ...formation,
    id: 'objective',
    kind: 'price-objective',
    label: 'Double top bearish objective',
    evidence: {},
    geometry: { type: 'point', points: [{ time: startTime, price: 79_000 }] },
  }),
  makeRow('older formation', 'pattern-event', {
    family: 'pattern',
    state: 'expired',
    intervalSeconds: 300,
  }),
];

const DialogControls = (props) => {
  const [dialog, onDialogChange] = useState(null);
  return <ChartOverlayControls {...props} dialog={dialog} onDialogChange={onDialogChange} />;
};

const Controls = () => {
  const [preferences, setPreferences] = useState(defaultOverlayPreferences);
  const [selectedId, onSelect] = useState(null);
  return (
    <DialogControls
      marketRows={marketRows}
      visibleRows={select({ marketRows, preferences, selectedId })}
      intervals={getChartOverlayIntervals(marketRows)}
      preferences={preferences}
      onPreferencesChange={setPreferences}
      selectedId={selectedId}
      onSelect={onSelect}
    />
  );
};

it('inspects formation evidence, conditions, objectives and pivots from the keyboard-accessible picker', async () => {
  const user = userEvent.setup();
  render(<Controls />);
  const inspect = screen.getByRole('combobox', { name: 'Inspect a chart marking' });
  await user.type(inspect, 'pivots');
  expect(screen.getByRole('option', { name: /Double top pivots/ })).toBeVisible();
  expect(screen.queryByRole('option', { name: /neckline/ })).toBeNull();
  await user.keyboard('{Enter}');
  const trigger = screen.getByRole('button', { name: 'Marking details' });
  trigger.focus();
  fireEvent.click(trigger);
  const details = within(screen.getByRole('dialog', { name: 'Double top pivots' }));
  expect(details.getByRole('heading', { name: 'Double top pivots' })).toBeVisible();
  for (const text of [
    'equal highs',
    'rising volume',
    'unvalidated',
    'bearish $79,000.00',
    'A close above the upper edge opposes the formation.',
    'An eligible close below the fitted boundary would confirm the formation. Its last measured level was $80,000.00.',
  ]) {
    expect(details.getByText(text)).toBeVisible();
  }
  fireEvent.click(details.getByText('Detector anchors (1)'));
  expect(details.getByText(/first extreme · confirmed · \$80,010/)).toBeVisible();
  fireEvent.click(details.getByRole('button', { name: 'Close marking details' }));
  expect(trigger).toHaveFocus();
  expect(screen.getByText(/^Double top pivots ·/)).toBeVisible();
  expect(screen.queryByRole('region', { name: 'Selected chart marking' })).toBeNull();
});

it('offers overlay toggles and lets a user show only completed formations on a selected timeframe', async () => {
  const user = userEvent.setup();
  render(<Controls />);
  fireEvent.click(screen.getByText('Overlay settings'));
  expect(screen.getAllByRole('checkbox')).toHaveLength(12);
  expect(screen.getByLabelText('Market regime changes')).toBeChecked();
  expect(screen.getByLabelText('Supertrend (300, 2) levels')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('Chart patterns'));
  expect(
    screen.getByText('No markings match this timeframe and the enabled overlays.'),
  ).toBeVisible();
  fireEvent.click(screen.getByLabelText('Historical or completed patterns'));
  expect(screen.getByText('1 chart marking')).toBeVisible();
  const timeframe = screen.getByRole('combobox', { name: 'Evidence timeframe' });
  await user.type(timeframe, '1m');
  await user.click(screen.getByRole('option', { name: '1m' }));
  expect(screen.queryByRole('combobox', { name: 'Inspect a chart marking' })).toBeNull();
  await user.type(timeframe, '5m');
  await user.click(screen.getByRole('option', { name: '5m' }));
  fireEvent.click(screen.getByRole('button', { name: 'Close overlay settings' }));
  await user.click(screen.getByRole('combobox', { name: 'Inspect a chart marking' }));
  expect(screen.getByRole('option', { name: /older formation/ })).toBeInTheDocument();
});

it('holds a selected forecast across live issue replacement and clears it when its layer is hidden', () => {
  const issue = makeRow('original price estimate', 'forecast-endpoint', {
    family: 'forecast',
    basis: 'projected',
    explanation: 'Original forecast evidence.',
  });
  const next = {
    ...issue,
    id: 'latest price estimate',
    label: 'New estimate',
    detectedAt: startTime + minute,
  };
  const selectIssue = jest.fn();
  const props = {
    preferences: defaultOverlayPreferences,
    onPreferencesChange: jest.fn(),
    onSelect: selectIssue,
    selectedId: issue.id,
  };
  const { rerender } = render(<DialogControls {...props} visibleRows={[issue]} />);
  rerender(<DialogControls {...props} visibleRows={[next]} />);
  expect(screen.getByText(/^Previous issue · original price estimate/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Marking details' }));
  expect(screen.getByText(/Inspecting a previous forecast issued/)).toBeVisible();
  expect(screen.getByText('Original forecast evidence.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close marking details' }));
  fireEvent.click(screen.getByText('Overlay settings'));
  fireEvent.click(screen.getByLabelText('Forecast paths'));
  expect(selectIssue).toHaveBeenCalledWith(null);
  rerender(<DialogControls {...props} selectedId={null} visibleRows={[next]} />);
  expect(screen.queryByRole('region', { name: 'Selected chart marking' })).toBeNull();
});
