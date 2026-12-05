import { analyzeChartHypothesis } from '../../utils/chartHypothesis.utils.js';
import { atHorizon, candleAt, minuteCandles, observeAt } from './helpers/chartPrices';

jest.mock('../../utils/chartHypothesis.utils.js', () => {
  const actual = jest.requireActual('../../utils/chartHypothesis.utils.js');
  return { ...actual, analyzeChartHypothesis: jest.fn(actual.analyzeChartHypothesis) };
});

const actualHypothesis = jest.requireActual(
  '../../utils/chartHypothesis.utils.js',
).analyzeChartHypothesis;

// Replay identical closed candles and receipts through two fresh trackers. On the second
// pass only, withhold one measured feature from the selected horizon's hypothesis.
const compareForecasts = (shapes, horizon, omitFeature) => {
  const candles = minuteCandles(shapes);
  const issue = () => atHorizon(observeAt(candles, [candles.at(-1).receivedAt])[0], horizon);
  analyzeChartHypothesis.mockImplementation(actualHypothesis);
  const observed = issue();
  analyzeChartHypothesis.mockImplementation((input) =>
    actualHypothesis(
      input.frame.intervalSeconds === 60 && input.horizonSeconds === horizon
        ? omitFeature(input)
        : input,
    ),
  );
  const without = issue();
  return { observed, without };
};

it('reduces the bullish target when confirmed pivots diverge from RSI', () => {
  // Synthetic BTC-USD minute highs, lows and closes. Each bar opens at the prior close.
  const quotes = [
    [60000, 59580, 59700],
    [60960, 59460, 60660],
    [61680, 60420, 61320],
    [61500, 60540, 60660],
    [60840, 60360, 60660],
    [61020, 60180, 60360],
    [61320, 60300, 61020],
    [61320, 60060, 60360],
    [61620, 60060, 61320],
    [62280, 61260, 61920],
    [62040, 61200, 61260],
    [61320, 60900, 60900],
    [61260, 60840, 60960],
    [61620, 60840, 61560],
    [61680, 60600, 60960],
    [61080, 60300, 60480],
    [61140, 60240, 60960],
    [61080, 60000, 60300],
    [60660, 60180, 60240],
    [61440, 60000, 61260],
    [61380, 61080, 61140],
    [61680, 60900, 61620],
    [61860, 60840, 61020],
    [61200, 60660, 61140],
    [61380, 60420, 60660],
    [60960, 60600, 60720],
  ];
  const shapes = quotes.map((quote, i) => [quotes[i - 1]?.[2] ?? 60000, ...quote]);
  const { observed, without } = compareForecasts(shapes, 60, (input) => ({
    ...input,
    indicators: {
      ...input.indicators,
      divergences: input.indicators.divergences.filter(
        (d) => !(d.type === 'regular' && d.direction === 'bearish' && d.barsSinceConfirmation <= 2),
      ),
    },
  }));
  expect(observed.contradictoryEvidence).toContainEqual(
    expect.stringMatching(/regular bearish RSI divergence/),
  );
  expect(observed).toMatchObject({
    status: 'issued',
    outlook: 'bullish',
    projectionStrength: 'contested',
  });
  expect(without).toMatchObject({
    status: 'issued',
    outlook: 'bullish',
    projectionStrength: 'provisional',
  });
  expect(observed.expectedDisplacement).toBeGreaterThan(0);
  expect(observed.expectedDisplacement).toBeLessThan(without.expectedDisplacement);
});

it('withholds a continuation after the latest advancing leg exhausts', () => {
  const close = (i) => 600 * (100 + 0.25 * i + (3 + 1.4 * Math.sin(i * 0.13)) * Math.sin(i * 0.54));
  const shapes = Array.from({ length: 28 }, (_, i) => {
    const open = close(i - 1);
    const last = close(i);
    return [open, Math.max(open, last) + 78, Math.min(open, last) - 78, last];
  });
  const { observed, without } = compareForecasts(shapes, 180, ({ frame, ...input }) => ({
    ...input,
    frame: {
      ...frame,
      regime: {
        ...frame.regime,
        descriptors: frame.regime.descriptors.filter((value) => value !== 'exhaustion'),
      },
    },
  }));
  expect(observed).toMatchObject({
    status: 'uncertain',
    hypothesis: 'trend-continuation',
    expectedDisplacement: null,
  });
  expect(observed.contradictoryEvidence).toContainEqual(
    expect.stringMatching(/latest leg exhausted/),
  );
  expect(without).toMatchObject({ status: 'issued', outlook: 'bullish' });
  expect(without.expectedDisplacement).toBeGreaterThan(0);
});

it('issues an upward target when the final minute rejects support', () => {
  const closes = [
    106.4, 107, 105.8, 107, 107.8, 108, 109.4, 109.9, 109.9, 109.6, 111.1, 111.1, 111.8, 112, 110.7,
    109.7,
  ];
  const shapes = closes.map((price) => candleAt(price * 600, 60));
  const touchRows = minuteCandles(shapes);
  analyzeChartHypothesis.mockImplementation(actualHypothesis);
  const touchOnly = atHorizon(observeAt(touchRows, [touchRows.at(-1).receivedAt])[0], 60);
  expect(touchOnly.outlook).toBe('uncertain');
  shapes[shapes.length - 1] = [109.8, 110.2, 109.45, 109.85].map((price) => price * 600);
  const { observed, without } = compareForecasts(shapes, 60, ({ frame, ...input }) => ({
    ...input,
    frame: {
      ...frame,
      levels: {
        ...frame.levels,
        zoneEvents: frame.levels.zoneEvents.filter(
          (event) =>
            !(
              event.barEndAt === frame.endAt &&
              event.type === 'rejection' &&
              event.side === 'support'
            ),
        ),
      },
    },
  }));
  expect(observed).toMatchObject({ status: 'issued', outlook: 'bullish', hypothesis: 'rejection' });
  expect(observed.supportingEvidence).toContainEqual(
    expect.stringMatching(/rejection at the issued support zone/),
  );
  expect(observed.expectedDisplacement).toBeGreaterThan(0);
  expect(without).toMatchObject({ status: 'uncertain', expectedDisplacement: null });
});
