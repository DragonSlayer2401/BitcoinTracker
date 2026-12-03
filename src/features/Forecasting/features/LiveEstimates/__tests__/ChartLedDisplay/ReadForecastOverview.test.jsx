import { act, isInaccessible, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Forecasting from '../../../../Forecasting';

const forecasts = [
  {
    horizonSeconds: 60,
    intervalSeconds: 60,
    status: 'issued',
    outlook: 'bullish',
    expectedPrice: 50_010,
    expectedDisplacement: 10,
    supportingEvidence: ['The last two closes moved higher.', 'Price held above support.'],
    contradictoryEvidence: ['Volume fell on the second close.'],
  },
  {
    horizonSeconds: 180,
    intervalSeconds: 60,
    status: 'issued',
    outlook: 'bearish',
    expectedPrice: 49_975,
    expectedDisplacement: -25,
    supportingEvidence: ['The three-minute trend is falling.', 'Price fell below the prior close.'],
    contradictoryEvidence: ['Buyers defended the latest low.'],
  },
  {
    horizonSeconds: 300,
    status: 'insufficient_evidence',
    limitations: ['insufficient_contiguous_price_history'],
  },
];

it('reads direction, expected move, price, and chart evidence for the chosen horizon', async () => {
  const user = userEvent.setup();
  render(<Forecasting now={0} marketData={{}} estimates={{ chartIssue: { forecasts } }} />);
  const horizon = screen.getByRole('combobox', { name: 'Price horizon' });
  const metric = (label) => screen.getByText(label).nextElementSibling;
  expect(screen.getByText('Bullish')).toBeVisible();
  expect(metric('Expected move')).toHaveTextContent('+$10.00');
  expect(metric('Expected price')).toHaveTextContent('$50,010.00');
  expect(screen.getByRole('heading', { name: 'Chart evidence' })).toBeVisible();
  expect(screen.getByText(forecasts[0].supportingEvidence[0])).toBeVisible();
  expect(screen.getByText(forecasts[0].contradictoryEvidence[0])).toBeVisible();
  expect(screen.queryByText(forecasts[0].supportingEvidence[1])).toBeNull();
  for (const name of ['Current market position', 'Kalshi settlement forecast']) {
    expect(screen.queryByRole('region', { name })).toBeNull();
  }
  await user.type(horizon, '3 min');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  await user.click(screen.getByRole('option', { name: '3 min' }));
  expect(screen.getByText('Bearish')).toBeVisible();
  expect(metric('Expected move')).toHaveTextContent('-$25.00');
  expect(metric('Expected price')).toHaveTextContent('$49,975.00');
  expect(screen.getByText(forecasts[1].supportingEvidence[0])).toBeVisible();
  expect(screen.queryByText(forecasts[0].supportingEvidence[0])).toBeNull();
  const evidence = screen.getByRole('button', { name: 'View chart evidence' });
  await user.click(evidence);
  const evidenceDialog = within(screen.getByRole('dialog', { name: 'Chart evidence · 3 min' }));
  expect(evidenceDialog.getByText(forecasts[1].supportingEvidence[1])).toBeVisible();
  expect(evidenceDialog.getByText(forecasts[1].contradictoryEvidence[0])).toBeVisible();
  expect(evidenceDialog.queryByText(forecasts[0].contradictoryEvidence[0])).toBeNull();
  await user.click(evidenceDialog.getByRole('button', { name: 'Close chart evidence' }));
  expect(evidence).toHaveFocus();

  const details = screen.getByRole('button', { name: 'Forecast details' });
  await user.click(details);
  const dialog = within(screen.getByRole('dialog', { name: 'Forecast details' }));
  const detailHorizon = dialog.getByRole('combobox', { name: 'Price horizon' });
  expect(dialog.getByText('3 min')).toBeVisible();
  for (const name of ['Current market position', 'Kalshi settlement forecast']) {
    expect(dialog.getByRole('region', { name })).toBeVisible();
  }
  await user.type(detailHorizon, '5 min');
  expect(dialog.getByRole('option', { name: '5 min' })).toBeVisible();
  await user.keyboard('{Escape}');
  expect(dialog.queryByRole('listbox')).toBeNull();
  expect(detailHorizon).toHaveFocus();
  await user.type(detailHorizon, '5 min{Enter}');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Forecast details' })).toBeNull();
  expect(details).toHaveFocus();
  expect(screen.getByText('5 min')).toBeVisible();
  expect(screen.getByText('Insufficient chart evidence')).toBeVisible();
  expect(metric('Expected move')).toHaveTextContent('Unavailable');
  expect(metric('Expected price')).toHaveTextContent('Unavailable');
  expect(screen.getByText('More consecutive closed candles are needed.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'View chart evidence' })).toBeNull();
});

it('uses spare panel height for complete evidence rows and keeps the rest available in the dialog', async () => {
  const longEvidence = 'A long explanation spanning several lines.';
  const shortEvidence = 'Price held above support.';
  const observations = [forecasts[0].supportingEvidence[0], longEvidence, shortEvidence];
  const user = userEvent.setup();
  let availableHeight = 80;
  const observers = new Set();
  const originalObserver = window.ResizeObserver;
  window.ResizeObserver = jest.fn().mockImplementation((callback) => {
    const targets = new Set();
    const notify = () =>
      callback(
        [...targets].map((target) => ({ target, contentRect: target.getBoundingClientRect() })),
      );
    observers.add(notify);
    return {
      observe: (target) => {
        targets.add(target);
        if (!target.closest('.chart-evidence-extra')) return;
        // JSDOM has no layout. The panel has a resizable slot; one wrapped row
        // is taller than the initial slot and later fits when the panel grows.
        const isSlot = target.matches('.chart-evidence-extra');
        target.getBoundingClientRect = () => ({
          width: 360,
          height: isSlot ? availableHeight : target.textContent.includes(longEvidence) ? 120 : 24,
        });
        queueMicrotask(() => {
          if (observers.has(notify)) notify();
        });
      },
      unobserve: (target) => targets.delete(target),
      disconnect: () => observers.delete(notify),
    };
  });
  const resizeTo = (height) => {
    availableHeight = height;
    act(() => {
      for (const notify of observers) notify();
    });
  };
  try {
    const issue = {
      forecasts: [
        {
          ...forecasts[0],
          supportingEvidence: observations,
          primaryPattern: { type: 'double_bottom', state: 'developing' },
          support: [49_990],
          confirmations: { rsi: 0 },
        },
        forecasts[1],
      ],
    };
    render(<Forecasting now={0} marketData={{}} estimates={{ chartIssue: issue }} />);
    const summary = within(screen.getByRole('region', { name: 'Chart evidence' }));
    const shows = (line) => summary.queryAllByText(line).some((item) => !isInaccessible(item));
    await waitFor(() => expect(shows(shortEvidence)).toBe(true));
    expect(shows('Double bottom · Developing')).toBe(true);
    expect(shows('$49,990.00')).toBe(true);
    expect(shows(longEvidence)).toBe(false);
    resizeTo(220);
    await waitFor(() => expect(shows(longEvidence)).toBe(true));
    resizeTo(0);
    await waitFor(() => expect(shows(shortEvidence)).toBe(false));
    expect(shows(observations[0])).toBe(true);
    await user.click(summary.getByRole('button', { name: 'View chart evidence' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Chart evidence · 1 min' }));
    expect(dialog.getByText(longEvidence)).toBeVisible();
    expect(dialog.getByText(shortEvidence)).toBeVisible();
    expect(dialog.getByText('RSI').nextElementSibling).toHaveTextContent('0');
    await user.click(dialog.getByRole('button', { name: 'Close chart evidence' }));
    resizeTo(220);
    await user.type(screen.getByRole('combobox', { name: 'Price horizon' }), '3 min{Enter}');
    await waitFor(() => expect(shows(forecasts[1].supportingEvidence[1])).toBe(true));
    expect(shows(shortEvidence)).toBe(false);
    expect(shows(longEvidence)).toBe(false);
    expect(shows('$49,990.00')).toBe(false);
  } finally {
    if (originalObserver) window.ResizeObserver = originalObserver;
    else delete window.ResizeObserver;
  }
});
