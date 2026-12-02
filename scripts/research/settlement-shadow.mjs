// @ts-check
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareSettlementCheckpoint } from '../../src/features/ForecastResearch/features/EventDatasets/utils/settlementShadow.utils.js';
import {
  directionalBenchmarkPolicy,
  validateMarketGrid,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import { createDirectionalArchive } from './directionalArchive.mjs';
import {
  readMarketManifest,
  readPanelFile,
  sha256,
  visitMarketSnapshots,
} from './frozenMarketPanel.mjs';
import { getResearchImplementation } from './researchImplementation.mjs';
import { getShadowEvidence, readShadowEvidence } from './settlementShadowEvidence.mjs';

const help = `Compare archived Kalshi checkpoints with independent Phase 5 forecasts offline.

pnpm research:settlement-shadow HOLDOUT_MARKET_PANEL DIRECTIONAL_LEARNING_EXPORT [options]

--kalshi-directory PATH  Restore the panel's verified Kalshi recordings for the as-of rule
                        specification and exact decimal BRTI slots. Repeat per capture directory.
--output NEW_DIRECTORY  Save immutable comparisons and a hash-bound report in a fresh directory.
--json                  Print the complete coverage report. No database or network is used.
`;

const readLines = (input) =>
  input.trimEnd()
    ? input
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line))
    : [];
const key = (at, horizon) => at + '/' + horizon;
const readForecasts = async (directory, learning, manifest, snapshots, wanted) => {
  const name = 'holdout-forecasts.jsonl';
  const expected = learning.files[name];
  assert.ok(expected, 'A completed Phase 5 holdout forecast export is required');
  const stream = createReadStream(path.join(directory, name));
  const digest = createHash('sha256');
  stream.on('data', (chunk) => digest.update(chunk));
  const seen = new Set();
  const selected = new Map();
  const { provenance, direction } = manifest.configuration;
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      const forecast = JSON.parse(line);
      const id = key(forecast.decisionAt, forecast.horizonSeconds);
      assert.ok(
        forecast.schemaVersion === 'directional-forecast-v1' &&
          forecast.provenance === provenance &&
          forecast.sourceId === direction.sourceId &&
          forecast.instrument === direction.instrument &&
          forecast.currency === direction.currency &&
          snapshots.has(forecast.decisionAt) &&
          snapshots.get(forecast.decisionAt) === forecast.snapshotId &&
          direction.horizons.includes(forecast.horizonSeconds) &&
          (forecast.modelAvailableAt == null || forecast.modelAvailableAt <= forecast.decisionAt) &&
          !seen.has(id),
        'Invalid, duplicated or mismatched as-of directional forecast',
      );
      seen.add(id);
      if (wanted.has(id))
        selected.set(id, { directionalForecast: forecast, forecastId: 'sha256:' + sha256(line) });
    }
  } finally {
    stream.destroy();
  }
  assert.equal(seen.size, expected.rows, 'Forecast count mismatch');
  assert.equal(seen.size, snapshots.size * direction.horizons.length, 'Incomplete holdout grid');
  assert.equal(digest.digest('hex'), expected.sha256, 'Forecast content digest mismatch');
  return selected;
};

const run = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      json: { type: 'boolean' },
      output: { type: 'string' },
      'kalshi-directory': { type: 'string', multiple: true },
    },
  });
  if (values.help) return console.log(help);
  if (positionals.length !== 2)
    throw new Error('Provide the frozen holdout panel and its Phase 5 learning export.');
  const [panel, directory] = positionals;
  const manifest = await readMarketManifest(panel);
  const config = manifest.configuration;
  validateMarketGrid(config);
  assert.deepEqual(config.direction, directionalBenchmarkPolicy, 'Unsupported market grid');
  const reportBytes = await readFile(path.join(directory, 'report.json'));
  const learning = JSON.parse(reportBytes.toString());
  assert.ok(
    learning.schemaVersion === 'directional-learning-report-v1' &&
      learning.holdoutDatasetId === manifest.datasetId &&
      learning.provenance === config.provenance &&
      ['synthetic-fixture', 'original-recording'].includes(config.provenance),
    'Directional holdout identity or provenance differs from the frozen market panel',
  );
  const schedule = readLines(await readPanelFile(panel, manifest, 'settlement-panel.jsonl')).filter(
    (row) => row.requestedAt >= config.startAt && row.requestedAt <= config.endAt,
  );
  const keys = new Set();
  const wanted = new Set();
  for (const row of schedule) {
    const scheduleKey = key(row.ticker, row.requestedAt);
    assert.ok(!keys.has(scheduleKey), 'Duplicate settlement checkpoint');
    keys.add(scheduleKey);
    const at = row.cutoffAt ?? row.requestedAt;
    wanted.add(key(at, (row.expiresAt - at) / 1000));
    assert.ok(
      Number.isSafeInteger(at) &&
        at >= row.requestedAt &&
        at < row.expiresAt &&
        row.requestedAt === row.expiresAt - row.checkpointMinutes * 60_000 &&
        (!row.predictions.production.available ||
          (row.issueAt === row.cutoffAt &&
            row.recordedAt >= row.issueAt &&
            row.recordedAt <= config.asOf &&
            Number.isFinite(row.predictions.production.probability) &&
            row.predictions.production.probability >= 0 &&
            row.predictions.production.probability <= 1 &&
            typeof row.forecastId === 'string' &&
            typeof row.eventId === 'string' &&
            /^[0-9a-f]{64}$/.test(row.eventContentHash))),
      'Invalid archived checkpoint identity, probability or issue time',
    );
  }
  const snapshots = new Map();
  await visitMarketSnapshots(panel, manifest, (snapshot, id) =>
    snapshots.set(snapshot.decisionAt, id),
  );
  const forecasts = await readForecasts(directory, learning, manifest, snapshots, wanted);
  const quality = JSON.parse(await readPanelFile(panel, manifest, 'quality.json'));
  const evidence = await readShadowEvidence(values['kalshi-directory'], quality, config.provenance);
  const implementation = await getResearchImplementation(
    fileURLToPath(new URL('../../', import.meta.url)),
  );
  const counts = {
    scheduled: schedule.length,
    incumbentIssued: 0,
    matchedForecasts: 0,
    prospectiveShadow: 0,
    completeLocalWindow: 0,
    paired: 0,
    fallbacks: 0,
  };
  const reasons = {};
  const digest = createHash('sha256');
  const archive = values.output ? await createDirectionalArchive(values.output) : null;
  try {
    for (const checkpoint of schedule) {
      const at = checkpoint.cutoffAt ?? checkpoint.requestedAt;
      const matched = forecasts.get(key(at, (checkpoint.expiresAt - at) / 1000));
      const row = compareSettlementCheckpoint({
        checkpoint,
        provenance: config.provenance,
        ...matched,
        ...(matched ? getShadowEvidence(evidence, checkpoint) : { contract: null }),
      });
      counts.incumbentIssued += Number(row.incumbent.available);
      counts.matchedForecasts += Number(Boolean(row.directional));
      counts.prospectiveShadow += Number(row.prospective);
      counts.completeLocalWindow += Number(row.shadow.quality === 'complete-local-window');
      counts.paired += Number(row.paired);
      counts.fallbacks += Number(Boolean(row.fallback));
      if (row.shadow.reason) reasons[row.shadow.reason] = (reasons[row.shadow.reason] ?? 0) + 1;
      digest.update(JSON.stringify(row)).update('\n');
      await archive?.append('comparisons.jsonl', row);
    }
    const report = {
      schemaVersion: 'settlement-shadow-report-v1',
      provenance: config.provenance,
      marketPanelId: manifest.datasetId,
      learningDatasetId: learning.datasetId,
      learningReportSha256: sha256(reportBytes),
      forecastFile: learning.files['holdout-forecasts.jsonl'],
      settlementPanelFile: manifest.files['settlement-panel.jsonl'],
      contractEvidenceSources: evidence.sources,
      startAt: config.startAt,
      endAt: config.endAt,
      asOf: config.asOf,
      implementation,
      counts,
      reasons,
      comparisonsSha256: digest.digest('hex'),
    };
    await archive?.finish(report);
    if (values.json) console.log(JSON.stringify(report));
    else {
      console.table([counts]);
      console.log('Shadow availability', reasons);
      console.log('Comparisons SHA-256', report.comparisonsSha256);
    }
  } catch (error) {
    await archive?.abort();
    throw error;
  }
};

try {
  await run();
} catch (error) {
  console.error('Settlement shadow failed.', error.message);
  process.exitCode = 1;
}
