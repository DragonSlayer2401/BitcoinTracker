import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createChartForecastTracker } from '../src/features/Forecasting/features/TechnicalForecast/utils/chartForecast.utils.js';
import { getHorizonForecasts } from '../src/features/Forecasting/features/TechnicalForecast/utils/chartHorizonReport.utils.js';
import { assessPricePaths } from '../src/features/Forecasting/features/TechnicalForecast/utils/assessPricePaths.utils.js';
import { createMarketChartAnnotations } from '../src/features/Forecasting/features/ChartAnnotations/utils/marketChartAnnotations.utils.js';
import { loadChartModelArtifact } from '../src/features/Forecasting/features/TechnicalForecast/utils/chartModel.utils.js';
import { fetchCoinbaseCandles } from '../src/services/coinbase/coinbase.service.js';
import { fetchCoinbaseTradeForecast } from '../src/services/coinbase/coinbaseTradeForecast.service.js';

const { values } = parseArgs({
  options: {
    input: { type: 'string' },
    structure: { type: 'boolean' },
    paths: { type: 'boolean' },
    annotations: { type: 'boolean' },
    'remaining-ms': { type: 'string' },
    model: { type: 'string' },
    'lookback-minutes': { type: 'string' },
    help: { type: 'boolean' },
  },
});

const readModel = async (file) => {
  if (file === undefined) return null;
  try {
    return await loadChartModelArtifact(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    console.error(
      'The requested chart model could not be read or verified. Using chart evidence where available.',
    );
    // A supplied but rejected model is distinguishable from an absent model.
    return {};
  }
};

const observeLiveSpot = async () => {
  const [minutes, trades] = await Promise.all([
    fetchCoinbaseCandles()
      .then((candles) => ({ candles, candlesAvailableAt: Date.now() }))
      .catch(() => {
        console.error('Public Coinbase minute candles are unavailable at this cutoff.');
        return {};
      }),
    fetchCoinbaseTradeForecast().then((tradeForecast) => ({
      tradeForecast,
      tradeForecastAvailableAt: Date.now(),
    })),
  ]);
  return { ...minutes, ...trades, asOf: Date.now() };
};

if (values.help) {
  console.log(
    'pnpm forecast:chart [--input FILE] [--model MODEL.json] [--lookback-minutes 1..180] [--structure] [--paths] [--annotations] [--remaining-ms N]\n' +
      'Default: fetch recent public Coinbase minute candles and trades for the short outlooks.\n' +
      'FILE: one receipt-dated price input or a chronological JSON array. Prints one JSON issue per cutoff.\n' +
      'horizonForecasts: best available forecast for each duration, with its own price source and anchor. forecasts: the single series used for the round and its paths.\n' +
      'MODEL: a chart model exported by research:train-chart. Unsupported horizons retain the heuristic.\n' +
      '--structure: include observed ranges, tracked zones and pattern lifecycles for this price series.\n' +
      '--annotations: include source-matched detector geometry and forecast coordinates known at each cutoff.\n' +
      '--paths: print the shared price paths and their boundary events. Use --remaining-ms for an exact duration up to 900000 ms.\n' +
      'The REST lookback defaults to 180 minutes. Recorded inputs use their own lookback.',
  );
} else {
  const remainingMs =
    values['remaining-ms'] === undefined ? undefined : Number(values['remaining-ms']);
  if (
    remainingMs !== undefined &&
    (!(values.paths || values.annotations) ||
      !Number.isSafeInteger(remainingMs) ||
      remainingMs <= 0 ||
      remainingMs > 900_000)
  ) {
    throw new Error(
      '--remaining-ms requires --paths or --annotations and a whole number of milliseconds from 1 to 900000.',
    );
  }
  const lookbackMs =
    values['lookback-minutes'] === undefined
      ? undefined
      : Number(values['lookback-minutes']) * 60_000;
  const tracker = createChartForecastTracker({
    model: await readModel(values.model),
    lookbackMs,
    captureAnnotations: values.annotations === true,
  });
  const input = values.input
    ? JSON.parse(await readFile(values.input, 'utf8'))
    : await observeLiveSpot();
  const issues = Array.isArray(input) ? input : [input];
  if (!issues.length) throw new Error('Supply at least one receipt-dated chart input.');
  for (const prices of issues) {
    const issue = tracker.observe(prices, undefined, prices.structureHistory);
    const evidence = tracker.getStructure();
    const paths =
      values.paths || values.annotations ? assessPricePaths(issue, evidence, remainingMs) : null;
    const output = {
      ...issue,
      horizonForecasts: getHorizonForecasts(
        issue,
        prices.sourceId ? null : prices.tradeForecast,
        prices.tradeForecastAvailableAt,
      ),
      ...(values.structure && { structure: evidence }),
      ...(values.paths && paths),
      ...(values.annotations && {
        annotations: createMarketChartAnnotations({
          issue,
          structure: evidence,
          chartEvidence: tracker.getAnnotationEvidence(),
          pricePaths: paths.pricePaths,
        }),
      }),
    };
    console.log(JSON.stringify(output));
  }
}
