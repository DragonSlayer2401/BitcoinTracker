import { webcrypto } from 'node:crypto';
import { TextEncoder } from 'node:util';
import { renderHook } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import {
  createMarketMetadata,
  createSpecifiedMarket,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import {
  computeChartModelId,
  loadChartModelArtifact,
  chartModelVersions,
  chartModelCellKey,
  extractChartModelRow,
} from '../../../TechnicalForecast/utils/chartModel.utils.js';
import useLiveChartForecast from '../../hooks/useLiveChartForecast.js';

const market = createSpecifiedMarket({ quantityRuleEvidence: null, roundingRuleEvidence: null });
const at = market.expiresAt - 90_000;
const quotes = (cutoff, end) => ({
  candles: Array.from({ length: 60 }, (_, i) => {
    const price = end - (59 - i) * 0.2;
    return {
      time: Math.floor(cutoff / 60_000) * 60_000 - (60 - i) * 60_000,
      open: price - 0.1,
      high: price + 0.15,
      low: price - 0.2,
      close: price,
      volume: 3,
    };
  }),
  candlesAvailableAt: cutoff,
});
const marketData = {
  ...quotes(at, 50_000),
  marketAvailableAt: market.receivedAt,
};
const input = { now: at, marketData, kalshiMarket: market };
const forecastAt = (issue, seconds) => issue.forecasts.find((f) => f.horizonSeconds === seconds);

it('uses the same price paths when a new target arrives and compares Coinbase scenario prices with the new target', () => {
  const { result, rerender } = renderHook(useLiveChartForecast, { initialProps: input });
  const first = result.current;
  const annotations = first.getAnnotations();
  expect(first.getAnnotations()).toBe(annotations);
  expect(annotations).toMatchObject({
    scope: 'market',
    asOf: at,
    status: 'available',
    series: { sourceId: 'coinbase-btc-usd' },
  });
  expect(annotations.annotations).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: 'forecast-path', basis: 'projected' }),
      expect.objectContaining({ kind: 'observed-range', basis: 'observed' }),
    ]),
  );
  expect(first.pricePaths).toMatchObject({ status: 'available', remaining: { elapsedMs: 90000 } });
  expect(first.boundaryEvents).toMatchObject({ issueId: first.pricePaths.id });
  expect(first.pathSettlement).toMatchObject({
    status: 'available',
    pathIssueId: first.pricePaths.id,
    sourceId: 'coinbase-btc-usd',
    remainingMs: 90000,
  });
  const higher = createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: 51000 }),
    quantityRuleEvidence: null,
    roundingRuleEvidence: null,
  });
  rerender({ ...input, kalshiMarket: higher });
  expect(result.current.getAnnotations()).toEqual(annotations);
  expect(result.current.pricePaths).toEqual(first.pricePaths);
  expect(result.current.pathSettlement.target).toBe(51000);
  expect(result.current.pathSettlement.scenarios.map((row) => row.spotSide)).toEqual(
    first.pricePaths.paths.map(() => 'DOWN'),
  );
  rerender({
    ...input,
    kalshiMarket: higher,
    marketData: { ...marketData, hasContractError: true },
  });
  expect(result.current.pathSettlement.status).toBe('unavailable');
  expect(result.current.pricePaths.id).toBe(first.pricePaths.id);
  expect(result.current.pricePaths.remaining).toBeNull();
});

it('keeps a committed chart and its original contract visible while the next dashboard tick is calculated', () => {
  const commits = [];
  const { result, rerender } = renderHook(
    (props) => {
      const view = useLiveChartForecast(props);
      useLayoutEffect(() => {
        commits.push(view);
      });
      return view;
    },
    { initialProps: input },
  );
  const first = result.current;
  const refresh = {
    ...input,
    kalshiMarket: { ...market, receivedAt: at + 500 },
    marketData: { ...marketData, marketAvailableAt: at + 500 },
  };
  rerender(refresh);
  expect(result.current.projection).toBe(first.projection);
  commits.length = 0;
  rerender({ ...refresh, now: at + 1000 });
  expect(commits.map((c) => c.issue?.decisionAt)).toEqual([at, at + 1000]);
  expect(commits.map((c) => c.projection?.cutoff)).toEqual([at, at + 1000]);

  const higher = createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: 51_000 }),
    now: at + 1500,
    quantityRuleEvidence: null,
    roundingRuleEvidence: null,
  });
  const changed = {
    ...input,
    now: at + 1000,
    kalshiMarket: higher,
    marketData: { ...marketData, marketAvailableAt: at + 1500 },
  };
  rerender(changed);
  expect(result.current.projection.target).toBeNull();
  expect(result.current.projection.probabilityYes).toBeNull();
  rerender({ ...changed, now: at + 2000 });
  expect(result.current.projection).toMatchObject({ target: 51_000, cutoff: at + 2000 });
});
const spot = Array.from({ length: 30 }, (_, i) => ({
  time: Math.floor(at / 60000) * 60000 - (30 - i) * 60000,
  open: 50_000 + i,
  high: 50_002 + i,
  low: 49_999 + i,
  close: 50_001 + i,
  volume: 3,
}));

it('keeps the Coinbase source when the displayed horizon changes', () => {
  const { result, rerender } = renderHook(useLiveChartForecast, {
    initialProps: { ...input, selectedHorizon: 900 },
  });
  const first = result.current;
  rerender({ ...input, selectedHorizon: 15 });
  expect(result.current.issue).toBe(first.issue);
  expect(result.current.projection).toBe(first.projection);
});

it('keeps the same issued chart when the verified contract changes and admits later receipts only at the next cutoff', () => {
  const { result, rerender } = renderHook(useLiveChartForecast, { initialProps: input });
  const original = result.current.issue;
  expect(original).toMatchObject({
    decisionAt: at,
    series: { sourceId: 'coinbase-btc-usd' },
    anchor: { price: 50_000, eventAt: Math.floor(at / 60_000) * 60_000, availableAt: at },
  });
  expect(forecastAt(original, 60)).toMatchObject({ status: 'issued', mode: 'heuristic' });
  expect(result.current.projection.probabilityYes).toEqual(expect.any(Number));
  const before = result.current.projection.probabilityYes;
  const higher = createSpecifiedMarket({
    raw: createMarketMetadata({ floor_strike: 51_000 }),
    quantityRuleEvidence: null,
    roundingRuleEvidence: null,
  });
  const changed = {
    ...marketData,
    ...quotes(at + 60_000, 50_002),
    derivatives: { covariates: [999] },
    stream: { pressure: 1 },
    ticker: { price: 90000 },
  };
  rerender({ ...input, marketData: changed, kalshiMarket: higher });
  expect(result.current.issue).toBe(original);
  expect(result.current.projection.probabilityYes).toBeLessThan(before);
  rerender({ ...input, now: at + 60_000, marketData: changed, kalshiMarket: higher });
  expect(result.current.issue.anchor).toMatchObject({
    price: 50_002,
    eventAt: Math.floor((at + 60_000) / 60_000) * 60_000,
  });
  rerender({ ...input, now: at - 1000 });
  expect(result.current).toEqual({ issue: null, projection: null });
});

it('uses observed closed Coinbase candles only after receipt and withholds the estimate when stale', () => {
  const first = {
    ...input,
    marketData: {
      ...marketData,

      candles: spot,
      candlesAvailableAt: at + 1000,
    },
  };
  const { result, rerender } = renderHook(useLiveChartForecast, { initialProps: first });
  expect(result.current.issue.anchor).toBeNull();
  rerender({ ...first, now: at + 1000 });
  expect(result.current.issue.series.sourceId).toBe('coinbase-btc-usd');
  expect(forecastAt(result.current.issue, 60).status).toBe('issued');
  expect(result.current.projection.status).toBe('available');
  rerender({ ...first, now: at + 120_000 });
  expect(result.current.issue.anchor).toBeNull();
  expect(result.current.projection.probabilityYes).toBeNull();
});

it('preserves the price session when a verified chart artifact arrives and holds its first eligible issue until browser receipt', async () => {
  const at = market.expiresAt - 120_000;
  const input = {
    now: at,
    kalshiMarket: market,
    marketData: { ...quotes(at, 50_000), marketAvailableAt: market.receivedAt },
  };
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis.crypto, 'subtle');
  const originalEncoder = Object.getOwnPropertyDescriptor(globalThis, 'TextEncoder');
  Object.defineProperty(globalThis.crypto, 'subtle', {
    configurable: true,
    value: webcrypto.subtle,
  });
  Object.defineProperty(globalThis, 'TextEncoder', { configurable: true, value: TextEncoder });
  try {
    const { result, rerender } = renderHook(useLiveChartForecast, { initialProps: input });
    const first = result.current.issue;
    const key = chartModelCellKey(extractChartModelRow(first, forecastAt(first, 60)));
    const payload = {
      ...chartModelVersions,
      datasetId: 'c'.repeat(64),
      sourceId: 'coinbase-btc-usd',
      construction: 'native-minutes',
      provenance: 'original-recording',
      lookbackMs: first.lookbackMs,
      trainedThrough: at - 86400000 * 3,
      calibratedThrough: at - 86400000 * 2,
      validatedThrough: at - 86400000,
      availableAt: at - 10000,
      cells: [
        {
          key,
          count: 12,
          days: 3,
          calibrationCount: 12,
          calibrationDays: 3,
          validationCount: 12,
          validationDays: 3,
          meanReturn: 0.001,
          lowerReturn: -0.001,
          upperReturn: 0.002,
          probabilityCounts: null,
        },
      ],
    };
    const model = await loadChartModelArtifact({
      ...payload,
      modelId: await computeChartModelId(payload),
    });
    const withModel = { ...input, model, modelAvailableAt: at + 2 };
    rerender(withModel);
    expect(result.current.issue).toBe(first);
    rerender({ ...withModel, now: at + 1 });
    expect(forecastAt(result.current.issue, 60).mode).toBe('heuristic');
    rerender({ ...withModel, now: at + 2 });
    expect(forecastAt(result.current.issue, 60)).toMatchObject({
      mode: 'trained',
      modelSelection: { modelId: model.modelId },
    });
    expect(result.current.issue.anchor).toEqual(first.anchor);
  } finally {
    if (originalCrypto) Object.defineProperty(globalThis.crypto, 'subtle', originalCrypto);
    else delete globalThis.crypto.subtle;
    if (originalEncoder) Object.defineProperty(globalThis, 'TextEncoder', originalEncoder);
    else delete globalThis.TextEncoder;
  }
});
it('compares Coinbase with the target and waits for a published Kalshi result after the close', () => {
  const ready = { ...input, marketData: { ...marketData, ...quotes(at, 50_010) } };
  const { result, rerender } = renderHook(useLiveChartForecast, { initialProps: ready });
  expect(result.current.projection.probabilityYes).toEqual(expect.any(Number));
  const closed = {
    ...ready,
    now: market.expiresAt,
    marketData: { ...ready.marketData, ...quotes(market.expiresAt, 50_010.4) },
  };
  rerender(closed);
  expect(result.current.projection).toMatchObject({
    reason: 'awaiting_exchange_result',
    officialResult: null,
  });
  const serverReceipt = market.expiresAt + 60_000;
  const browserReceipt = serverReceipt + 500;
  const finalMarket = {
    ...market,
    status: 'finalized',
    result: 'yes',
    settlementPrice: 50_010,
    settledAt: serverReceipt,
    receivedAt: serverReceipt,
  };
  const refresh = {
    ...closed,
    kalshiMarket: finalMarket,
    marketData: { ...closed.marketData, marketAvailableAt: browserReceipt },
  };
  rerender({ ...refresh, now: serverReceipt });
  expect(result.current.projection.officialResult).toBeNull();
  rerender({ ...refresh, now: browserReceipt - 1 });
  expect(result.current.projection.officialResult).toBeNull();
  rerender({ ...refresh, now: browserReceipt });
  expect(result.current.projection).toMatchObject({
    status: 'resolved',
    quality: 'official-finalized',
    officialResult: { result: 'YES', settlementPrice: 50_010, confirmedThrough: serverReceipt },
  });
  rerender({ ...refresh, now: browserReceipt, kalshiMarket: null });
  expect(result.current.projection).toMatchObject({
    status: 'unavailable',
    target: null,
    officialResult: null,
  });
});
