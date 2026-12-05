/** @jest-environment node */
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GET } from '@/app/api/research/chart-model/route';
import { chartModelVersions, computeChartModelId } from '../../utils/chartModel.utils';

jest.mock('server-only', () => ({}));

const request = (url = 'http://localhost/api/research/chart-model') => GET(new Request(url));
const signedFixture = async (provenance) => {
  const model = {
    ...chartModelVersions,
    sourceId: 'coinbase-btc-usd',
    construction: 'native-minutes',
    provenance,
    lookbackMs: 3_600_000,
    trainedThrough: 1,
    calibratedThrough: 2,
    validatedThrough: 3,
    availableAt: 4,
    datasetId: 'a'.repeat(64),
    cells: [
      {
        key: JSON.stringify([180, 60, 'bullish', 'none', 'none', 'none', 'provisional']),
        count: 8,
        days: 2,
        calibrationCount: 8,
        calibrationDays: 2,
        validationCount: 8,
        validationDays: 2,
        meanReturn: 0.001,
        lowerReturn: -0.002,
        upperReturn: 0.003,
        probabilityCounts: null,
      },
    ],
  };
  return { ...model, modelId: await computeChartModelId(model) };
};

test('serves only the operator-selected, verified chart artifact to the dashboard', async () => {
  const savedEnvironment = process.env;
  const directory = await mkdtemp(path.join(tmpdir(), 'chart-model-serving-'));
  const filename = path.join(directory, 'model.json');
  process.env = { ...savedEnvironment };
  for (const key of [
    'CHART_FORECAST_MODEL_PATH',
    'RESEARCH_API_USERNAME',
    'RESEARCH_API_PASSWORD',
    'VERCEL',
    'AWS_LAMBDA_FUNCTION_NAME',
    'NETLIFY',
  ])
    delete process.env[key];
  try {
    const empty = await request('http://localhost/api/research/chart-model?path=untrusted.json');
    expect(await empty.json()).toEqual({ model: null });
    process.env.CHART_FORECAST_MODEL_PATH = filename;
    const model = await signedFixture('original-recording');
    await writeFile(filename, JSON.stringify(model));
    const available = await request();
    expect(available.status).toBe(200);
    expect(available.headers.get('cache-control')).toBe('no-store');
    expect(await available.json()).toEqual({ model });
    for (const rejected of [
      await signedFixture('synthetic-fixture'),
      { ...model, trainedThrough: 0 },
      { ...model, modelId: 'b'.repeat(64) },
      { version: 'kalshi-ablation-v5' },
    ]) {
      await writeFile(filename, JSON.stringify(rejected));
      const unavailable = await request();
      expect(unavailable.status).toBe(503);
      expect(await unavailable.json()).toEqual({
        available: false,
        error: 'Configured chart model unavailable.',
      });
    }
    process.env.RESEARCH_API_USERNAME = 'test-user';
    process.env.RESEARCH_API_PASSWORD = 'test-only';
    expect((await request()).status).toBe(401);
  } finally {
    process.env = savedEnvironment;
    await unlink(filename).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    await rmdir(directory);
  }
});
