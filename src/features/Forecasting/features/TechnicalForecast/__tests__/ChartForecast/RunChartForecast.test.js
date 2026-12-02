/** @jest-environment node */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const runChartCommand = (exchange, ...args) => {
  const run = spawnSync(
    process.execPath,
    [
      '--import',
      'data:text/javascript,' + encodeURIComponent(exchange),
      '--import',
      'tsx',
      'scripts/chart-forecast.mjs',
      ...args,
    ],
    { encoding: 'utf8', env: { ...process.env, TSX_TSCONFIG_PATH: path.resolve('jsconfig.json') } },
  );
  if (run.status !== 0) throw run.error ?? new Error(run.stderr);
  return { issue: JSON.parse(run.stdout), errors: run.stderr };
};

const exchange = `
    const now = Date.UTC(2026, 0, 2, 12, 0, 1);
    Date.now = () => now;
    globalThis.fetch = async (url) => {
      const request = new URL(url);
      if (request.origin !== 'https://api.exchange.coinbase.com' ||
          request.pathname !== '/products/BTC-USD/candles' ||
          request.searchParams.get('granularity') !== '60') throw new Error('Unexpected feed');
      const lastEnd = Math.floor(now / 60000) * 60;
      return Response.json(Array.from({ length: 180 }, (_, i) =>
        [lastEnd - (180 - i) * 60, 999 + i, 1002 + i, 1000 + i, 1001 + i, 11]));
    };
  `;
it('warms the standalone forecast from public Coinbase candles with no collector, book or contract', () => {
  const { issue } = runChartCommand(exchange);
  expect(issue).toMatchObject({
    schemaVersion: 'chart-price-forecast-v2',
    series: { sourceId: 'coinbase-btc-usd' },
    anchor: { price: 1180 },
  });
  expect(issue.forecasts).toHaveLength(10);
  expect(issue.forecasts.find((row) => row.horizonSeconds === 15).status).toBe(
    'insufficient_evidence',
  );
  expect(issue.forecasts.find((row) => row.horizonSeconds === 180)).toMatchObject({
    mode: 'heuristic',
    status: 'issued',
    outlook: 'bullish',
    directionalProbability: null,
  });
});

it('uses the selected candle lookback and reports a rejected model while issuing a heuristic', () => {
  const { issue, errors } = runChartCommand(
    exchange,
    '--lookback-minutes',
    '60',
    '--model',
    'package.json',
  );
  expect(errors).toContain('could not be read or verified');
  expect(issue.lookbackMs).toBe(60 * 60_000);
  expect(issue.timeframes.find((frame) => frame.intervalSeconds === 60).consecutiveBars).toBe(59);
  expect(issue.forecasts.find((row) => row.horizonSeconds === 180)).toMatchObject({
    status: 'issued',
    mode: 'heuristic',
    directionalProbability: null,
    modelSelection: { status: 'fallback', reason: 'chart_model_not_verified', modelId: null },
  });
});

it('reports insufficient evidence at all ten horizons when the public price request fails', () => {
  const { issue, errors } = runChartCommand(
    "globalThis.fetch = async () => { throw new Error('offline'); };",
  );
  expect(errors).toContain('Coinbase candle history is unavailable');
  expect(issue.anchor).toBeNull();
  expect(issue.forecasts).toHaveLength(10);
  for (const forecast of issue.forecasts) {
    expect(forecast).toMatchObject({
      status: 'insufficient_evidence',
      expectedPrice: null,
      range: null,
      directionalProbability: null,
      limitations: ['missing_chart_bars'],
    });
  }
});

it('issues path and boundary forecasts from ordinary candles, including an exact requested duration', () => {
  const ordinary = runChartCommand(exchange).issue;
  const {
    issue: { pricePaths, boundaryEvents, remainingEvents, ...prices },
  } = runChartCommand(exchange, '--paths', '--remaining-ms', '78512');
  expect(prices).toEqual(ordinary);
  expect(pricePaths).toMatchObject({
    status: 'available',
    method: 'heuristic',
    probability: null,
    remaining: { elapsedMs: 78512 },
  });
  expect(pricePaths.horizons.find((row) => row.elapsedMs === 30000)).toMatchObject({
    status: 'unavailable',
    reason: 'horizon_below_observed_resolution',
  });
  expect(boundaryEvents).toMatchObject({
    issueId: pricePaths.id,
    status: 'available',
    horizonMs: 900000,
  });
  expect(remainingEvents).toMatchObject({ issueId: pricePaths.id, horizonMs: 78512 });
});

it('publishes source-bound annotations from the same issue without altering the default CLI output', () => {
  const { annotations, ...annotated } = runChartCommand(exchange, '--annotations').issue;
  expect(annotated).toEqual(runChartCommand(exchange).issue);
  expect(annotations).toMatchObject({
    schemaVersion: 'chart-annotations-v1',
    scope: 'market',
    asOf: annotated.decisionAt,
    series: { sourceId: 'coinbase-btc-usd' },
    status: 'available',
  });
  const paths = annotations.annotations.filter((row) => row.kind === 'forecast-path');
  expect(paths.length).toBeGreaterThan(0);
  expect(
    paths.every(
      (row) => row.geometry.points.at(-1).time > annotated.decisionAt && row.basis === 'projected',
    ),
  ).toBe(true);
});
