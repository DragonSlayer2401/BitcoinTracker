import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useGetCollectorHealthQuery } from '@/services/research/collectorHealth.api';
import ResearchData from '../../ResearchData';

jest.mock('@/services/research/collectorHealth.api', () => ({
  useGetCollectorHealthQuery: jest.fn(),
}));

it('requests health only for an open dialog and exports current chart records without starting collection or reading old data', async () => {
  const originalFetch = globalThis.fetch;
  const createUrl = URL.createObjectURL;
  const revokeUrl = URL.revokeObjectURL;
  const exportRow = { eventId: 'chart-record', version: 'chart-collector-event-v1' };
  useGetCollectorHealthQuery.mockImplementation((_, { skip }) =>
    skip
      ? {}
      : {
          data: {
            generatedAt: Date.now(),
            collectors: [],
            counts: { forecasts: 3, projected: 2, outcomes: 1 },
          },
        },
  );
  globalThis.fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({ rows: [exportRow], nextCursor: null }),
  }));
  URL.createObjectURL = jest.fn(() => 'blob:chart-download');
  URL.revokeObjectURL = jest.fn();
  const downloads = [];
  const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    downloads.push(this.download);
  });
  try {
    const user = userEvent.setup();
    render(<ResearchData />);
    expect(useGetCollectorHealthQuery).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({ skip: true }),
    );
    expect(globalThis.fetch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Research data' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Research data' }));
    expect(useGetCollectorHealthQuery).toHaveBeenLastCalledWith(
      undefined,
      expect.objectContaining({ skip: false }),
    );
    expect(dialog.getByText(/3 chart forecasts, 2 available settlement projections/)).toBeVisible();
    expect(dialog.getAllByRole('button', { name: /export/i })).toHaveLength(1);
    await user.click(dialog.getByRole('button', { name: 'Export chart records' }));
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      '/api/research/export?type=chart&limit=500',
      expect.objectContaining({ method: 'GET', credentials: 'same-origin' }),
    );
    expect(downloads).toEqual([expect.stringMatching(/^bitcoin-chart-[\d-]+\.jsonl$/)]);
    expect(dialog.getByRole('status')).toHaveTextContent('Exported 1');
  } finally {
    click.mockRestore();
    globalThis.fetch = originalFetch;
    URL.createObjectURL = createUrl;
    URL.revokeObjectURL = revokeUrl;
  }
});
