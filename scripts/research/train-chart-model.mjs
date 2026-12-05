// @ts-check
import { randomUUID } from 'node:crypto';
import { lstat, rename } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createChartTrainingArchive } from './chartTrainingArchive.mjs';
import { chartDatasetSchema, readChartTrainingPanel } from './chartTrainingPanel.mjs';
import { fitChartForecastArtifact } from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/chartForecastTraining.utils.js';

/** @param {string} output */
const requireNewOutput = async (output) => {
  try {
    await lstat(output);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error('Chart training output already exists: ' + output);
};

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    output: { type: 'string' },
    source: { type: 'string', default: 'coinbase-btc-usd' },
    help: { type: 'boolean' },
  },
});

if (values.help) {
  console.log(
    'pnpm research:train-chart PANEL [PANEL ...] --output NEW_DIRECTORY [--source coinbase-btc-usd]\n' +
      'Trains on Coinbase BTC-USD minute closes. Reads frozen market-foundation panels from one provenance and lookback. Writes chart training rows, a fit report, and model.json only when a cohort qualifies.',
  );
} else {
  if (!values.output || !positionals.length)
    throw new Error('Supply at least one market panel and a new --output directory.');
  const output = path.resolve(values.output);
  await requireNewOutput(output);
  const panel = await readChartTrainingPanel(positionals, values.source, Date.now());
  const { examples, panelIds, ...training } = panel;
  const rows = examples.map(({ row }) => row);
  const { artifact, report } = await fitChartForecastArtifact({
    ...training,
    rows,
    asOf: Date.now(),
    publicationClock: Date.now,
  });
  const staging = path.join(path.dirname(output), '.chart-training-' + randomUUID() + '.tmp');
  const archive = await createChartTrainingArchive(staging);
  try {
    for (const example of examples) await archive.append('examples.jsonl', example);
    if (artifact) await archive.append('model.json', artifact);
    await archive.finish({
      ...report,
      dataset: { ...chartDatasetSchema, ...training, panelIds, scheduledRows: rows.length },
    });
    // The directory is closed and non-empty. Concurrent exports can only win this rename once.
    await requireNewOutput(output);
    await rename(staging, output);
  } catch (error) {
    await archive.abort();
    throw error;
  }
  console.log(
    JSON.stringify({
      datasetId: training.datasetId,
      sourceId: training.sourceId,
      scheduledRows: rows.length,
      trained: Boolean(artifact),
      output: values.output,
    }),
  );
}
