import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ForecastComparisonDialog from '../../components/ForecastComparisonDialog';
import { saveForecastSnapshot } from '@/services/research/forecastMonitor/forecastMonitor.client.service';
import { useGetKalshiBenchmarkQuery } from '@/services/kalshi/kalshi.api';

jest.mock('@/services/kalshi/kalshi.api', () => ({ useGetKalshiBenchmarkQuery: jest.fn() }));
jest.mock('@/services/research/forecastMonitor/forecastMonitor.client.service', () => ({
  saveForecastSnapshot: jest.fn(),
}));

const start = Date.UTC(2026, 10, 30, 12);
const viewAt = (now) => (
  <ForecastComparisonDialog
    now={now}
    marketData={{ selectedMarket: null }}
    estimates={{
      kalshiMarket: null,
      forecast: { available: false, researchExperiment: { capturedAt: now } },
    }}
    onHide={() => {}}
  />
);

afterEach(cleanup);

test('a contractless observer previews without writing, keeps frozen evidence, and saves subsequent issues only while enabled', async () => {
  useGetKalshiBenchmarkQuery.mockReturnValue({ currentData: null });
  saveForecastSnapshot.mockImplementation(({ snapshot, streamId, latencyMs }) =>
    Promise.resolve({
      record: {
        snapshot,
        streamId,
        latencyMs,
        asOf: snapshot.asOf,
        ticker: null,
        changes: [],
        recordedAt: snapshot.asOf,
      },
    }),
  );
  const { rerender } = render(viewAt(start));
  expect(useGetKalshiBenchmarkQuery).toHaveBeenCalledWith(
    undefined,
    expect.objectContaining({ skip: false }),
  );
  expect(saveForecastSnapshot).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Freeze snapshot' }));
  fireEvent.click(screen.getByLabelText('Save snapshots while open'));
  rerender(viewAt(start + 5000));
  await screen.findByText('Snapshot saved.');
  expect(saveForecastSnapshot).toHaveBeenCalledTimes(1);
  const { snapshot, streamId } = saveForecastSnapshot.mock.calls[0][0];
  expect(snapshot).toMatchObject({
    ticker: null,
    asOf: start + 5000,
    coverage: { issued: 0, scheduled: 10 },
  });
  expect(screen.getByRole('button', { name: 'Resume live view' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Resume live view' }));
  saveForecastSnapshot.mockRejectedValueOnce(new Error('Archive offline.'));
  rerender(viewAt(start + 10000));
  await screen.findByText(/Could not confirm the snapshot save.*Archive offline/);
  rerender(viewAt(start + 15000));
  await waitFor(() => expect(saveForecastSnapshot).toHaveBeenCalledTimes(3));
  expect(saveForecastSnapshot.mock.calls[2][0].streamId).toBe(streamId);
  await screen.findByText('Snapshot saved.');
  fireEvent.click(screen.getByLabelText('Save snapshots while open'));
  rerender(viewAt(start + 20000));
  expect(saveForecastSnapshot).toHaveBeenCalledTimes(3);
});
