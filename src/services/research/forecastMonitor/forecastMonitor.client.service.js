import { requestResearch } from '../research.client.service';

export const saveForecastSnapshot = async (body) => {
  const receipt = await requestResearch('forecast-v2', { body });
  const issue = body.snapshot ?? body;
  const record = receipt?.record;
  if (
    !record ||
    record.streamId !== body.streamId ||
    record.ticker !== issue.ticker ||
    record.asOf !== issue.asOf ||
    record.errorCode !== (body.errorCode ?? null)
  ) {
    throw new Error('The monitor returned an incomplete receipt.');
  }
  return receipt;
};

export const readForecastSnapshots = async ({ ticker, asOf, before, signal }) => {
  const query = new URLSearchParams({ limit: '5' });
  if (ticker) query.set('ticker', ticker);
  if (asOf != null) query.set('asOf', String(asOf));
  if (before != null) query.set('before', String(before));
  const page = await requestResearch(`forecast-v2?${query}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
  });
  if (!Array.isArray(page?.records) || !page.totals) {
    throw new Error('The monitor returned an incomplete history page.');
  }
  return page;
};
