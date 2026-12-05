/** @jest-environment node */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { getHorizonForecasts } from '../../utils/chartHorizonReport.utils';
import { createLiveChartSession } from '../../../LiveEstimates/utils/liveChartForecast.utils';
import { createTechnicalStructureTracker } from '../../utils/technicalStructure.utils';
import { createMarketChartAnnotations } from '../../../ChartAnnotations/utils/marketChartAnnotations.utils';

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

const chartSourceFixture = (end) => {
  const candles = Array.from({ length: 60 }, (_, i) => ({
    time: end - (60 - i) * 60000,
    open: 1200 - i,
    high: 1201 - i,
    low: 1198 - i,
    close: 1199 - i,
    volume: 1,
  }));
  return { candles };
};

it('sees the saved Coinbase price vintages when restarting with only two current candles', () => {
  const end = Date.UTC(2026, 11, 5, 8);
  const { candles } = chartSourceFixture(end);
  const first = createTechnicalStructureTracker();
  createLiveChartSession({ observeStructure: first.observe })({
    now: end,
    marketData: { candles, candlesAvailableAt: end },
  });
  const saved = first.checkpoint('coinbase-btc-usd', 'original-recording');
  const restored = createTechnicalStructureTracker([saved]);
  const now = end + 1;
  const marketData = {
    candles: candles.slice(-2),
    candlesAvailableAt: now,
  };
  const fresh = createLiveChartSession()({ now, marketData });
  expect(fresh.issue.series.sourceId).toBe('coinbase-btc-usd');
  const warm = createLiveChartSession({ observeStructure: restored.observe })({ now, marketData });
  expect(warm.issue.series.sourceId).toBe('coinbase-btc-usd');
  expect(warm.issue.forecasts.at(-1)).toMatchObject({ intervalSeconds: 300, outlook: 'bearish' });
  expect(warm.issue.anchor.availableAt).toBe(end);
  expect(
    restored.observe.readSavedPriceHistory('coinbase-btc-usd', 'original-recording', end - 1),
  ).toBeNull();
});

it('uses current Coinbase movement for a minute from its current completed candles', () => {
  const at = Date.UTC(2026, 11, 5, 8);
  const { candles } = chartSourceFixture(at);
  const session = createLiveChartSession();
  const { issue } = session({
    now: at,
    marketData: {
      candles,
      candlesAvailableAt: at,
    },
  });
  expect(issue.series.sourceId).toBe('coinbase-btc-usd');
  expect(issue.forecasts.find((row) => row.horizonSeconds === 60)).toMatchObject({
    status: 'issued',
    recentMovement: true,
  });
  expect(session.getHorizonForecasts().find((row) => row.horizonSeconds === 60)).toMatchObject({
    series: { sourceId: 'coinbase-btc-usd' },
    intervalSeconds: 60,
    outlook: 'bearish',
    recentMovement: true,
  });
});

it('uses the same older pivot prices for the live forecast and the chart when the live feed has only recent candles', () => {
  const minute = 60_000;
  const now = Date.UTC(2026, 0, 2, 12, 0, 1);
  const end = Math.floor(now / minute) * minute;
  const candles = Array.from({ length: 42 }, (_, index) => {
    const price = index < 32 ? [100, 103, 106, 103, 100, 97, 94, 97][index % 8] : 100;
    return {
      time: end - (42 - index) * minute,
      open: price,
      close: price,
      high: price + 1,
      low: price - 1,
      volume: 5,
    };
  });
  const sourceId = 'coinbase-btc-usd';
  const marketData = { candles: candles.slice(-10), candlesAvailableAt: now };
  const cold = createLiveChartSession()({ now, marketData });
  const warm = createLiveChartSession()({
    now,
    marketData: {
      ...marketData,
      structureHistory: {
        [sourceId]: { sourceId, minutes: candles, availableAt: now, receivedAt: now },
      },
    },
  });
  const bands = warm.structure.timeframes.find((frame) => frame.intervalSeconds === 60).levels
    .zones;
  const forecast = warm.issue.forecasts.find((row) => row.horizonSeconds === 180);
  const coldForecast = cold.issue.forecasts.find((row) => row.horizonSeconds === 180);
  const chart = createMarketChartAnnotations({ issue: warm.issue, structure: warm.structure });
  for (const role of ['resistance', 'support']) {
    const zone = bands.find(
      (item) => item.classification === role && item.confirmationStatus === 'confirmed',
    );
    expect(zone).toBeDefined();
    const edge = role === 'support' ? zone.upper : zone.lower;
    expect(forecast[role]).toContain(edge);
    expect(coldForecast[role]).not.toContain(edge);
    expect(chart.annotations.find((row) => row.entityId === zone.id)).toMatchObject({
      evidence: { classification: role, confirmationStatus: 'confirmed' },
      geometry: {
        points: expect.arrayContaining([
          expect.objectContaining({ lower: zone.lower, upper: zone.upper }),
        ]),
      },
    });
  }
});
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

it('reads a one-minute public trade forecast when the live CLI has no minute candle data', () => {
  const feed = `
    const now = Date.UTC(2026, 11, 5, 8, 0, 1);
    Date.now = () => now;
    globalThis.fetch = async url => {
      if (new URL(url).pathname !== '/products/BTC-USD/trades') throw new Error('No candles');
      const rows = Array.from({length:365}, (_,i)=>({trade_id:i+1,time:new Date(now-182000+i*500).toISOString(),
        price:(44000+i/3+Math.sin(i/5)*4).toFixed(2),size:'0.01',side:'buy'})).reverse();
      return Response.json(rows);
    };`;
  const { issue } = runChartCommand(feed);
  expect(issue.forecasts.find((row) => row.horizonSeconds === 60).status).toBe(
    'insufficient_evidence',
  );
  expect(issue.horizonForecasts.find((row) => row.horizonSeconds === 60)).toMatchObject({
    status: 'issued',
    series: { sourceId: 'coinbase-btc-usd', construction: 'trade-history' },
    anchor: { eventAt: issue.decisionAt },
  });
  expect(issue.horizonForecasts.find((row) => row.horizonSeconds === 900).status).toBe(
    'insufficient_evidence',
  );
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
  expect(errors).toContain('Public Coinbase minute candles are unavailable');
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

it('keeps a foreign trade out of the horizon report when a Coinbase minute forecast is unavailable', () => {
  const now = Date.UTC(2026, 0, 1, 12);
  const report = {
    series: {
      sourceId: 'coinbase-btc-usd',
      construction: 'native-minutes',
      instrument: 'BTC-USD',
      currency: 'USD',
    },
    decisionAt: now,
    provenance: 'original-recording',
    anchor: null,
    forecasts: [{ status: 'insufficient_evidence', horizonSeconds: 60 }],
  };
  const tape = {
    validUntil: now + 5_000,
    issue: {
      ...report,
      series: { ...report.series, construction: 'trade-history' },
      anchor: { price: 104, eventAt: now, availableAt: now },
      forecasts: [{ status: 'issued', horizonSeconds: 60, intervalSeconds: 5, expectedPrice: 105 }],
    },
  };
  expect(getHorizonForecasts(report, tape, now)[0]).toMatchObject({
    status: 'issued',
    expectedPrice: 105,
    series: tape.issue.series,
  });
  const foreign = {
    ...tape,
    issue: {
      ...tape.issue,
      forecasts: [{ ...tape.issue.forecasts[0], sourceId: 'foreign-venue', expectedPrice: 900 }],
    },
  };
  expect(getHorizonForecasts(report, foreign, now)[0]).toMatchObject({
    status: 'insufficient_evidence',
    series: report.series,
  });
});
