import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  absorptionEvaluationPolicy as policy,
  evaluateAbsorptionResponses,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/absorptionEvaluation.utils.js';
import {
  directionalBenchmarkPolicy,
  labelBenchmarkMovement,
  validateMarketGrid,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import { measureAbsorptionWindow } from '../../src/features/Forecasting/features/TechnicalForecast/utils/marketPressure.utils.js';
import { createMarketReplay } from '../../src/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js';
import { readAbsorptionRecordings } from '../../src/services/research/marketFoundation/absorptionRecordings.service.js';
import { createDirectionalArchive } from './directionalArchive.mjs';
import { sha256 } from './frozenMarketPanel.mjs';
import { getResearchImplementation } from './researchImplementation.mjs';

const help = `Evaluate Phase 4B pressure against subsequent official BRTI movement.

pnpm research:absorption --directory PATH --start UTC --end UTC --as-of UTC --output NEW_DIRECTORY

Supply a directory of completed native coinbase-spot, market-raw and/or kalshi-market
recordings. The grid includes both UTC minute boundaries. Each 30-second window is
joined to the exact BRTI endpoint 60 seconds later with a ten-minute revision allowance.
The report retains every scheduled decision and writes one audit row per venue.
Use --synthetic only for isolated fixture recordings.`;

const parseUtc = (value) => {
  const time = Date.parse(value);
  if (
    !Number.isFinite(time) ||
    !value.endsWith('Z') ||
    new Date(time).toISOString() !== value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z')
  )
    throw new Error('Use a UTC timestamp such as 2026-11-30T12:00:00Z.');
  return time;
};

const run = async () => {
  const { values } = parseArgs({
    options: {
      directory: { type: 'string' },
      start: { type: 'string' },
      end: { type: 'string' },
      'as-of': { type: 'string' },
      output: { type: 'string' },
      synthetic: { type: 'boolean', default: false },
      help: { type: 'boolean' },
    },
  });
  if (values.help) return console.log(help);
  if (!values.directory || !values.output)
    throw new Error('Supply --directory and --output. See --help.');
  const startAt = parseUtc(values.start);
  const endAt = parseUtc(values.end);
  const asOf = parseUtc(values['as-of']);
  validateMarketGrid({ startAt, endAt, asOf });
  if (asOf > Date.now()) throw new Error('The evaluation cutoff is still in the future.');
  const provenance = values.synthetic ? 'synthetic-fixture' : 'original-recording';
  const { observations, sources } = await readAbsorptionRecordings({
    directory: path.resolve(values.directory),
    synthetic: values.synthetic,
  });
  if (!sources.some((source) => source.status === 'verified'))
    throw new Error('No completed market recording was found.');
  const decisions = [];
  const decisionReplay = createMarketReplay({
    provenance,
    observations: observations.filter((row) => row.availableAt <= endAt),
    freshnessMs: directionalBenchmarkPolicy.freshnessMs,
  });
  for (
    let decisionAt = startAt;
    decisionAt <= endAt;
    decisionAt += directionalBenchmarkPolicy.gridMs
  ) {
    const snapshot = decisionReplay.asOf(decisionAt);
    const windows = Object.fromEntries(
      policy.venueIds.map((id) => [
        id,
        measureAbsorptionWindow(snapshot, id, policy.observationSeconds),
      ]),
    );
    decisions.push({
      decisionAt,
      snapshotId: sha256(JSON.stringify(snapshot)),
      indexSource: snapshot.sources[policy.targetSourceId],
      windows,
    });
  }
  const decisionSha256 = sha256(JSON.stringify(decisions));
  const labelReplay = createMarketReplay({
    provenance,
    observations: observations.filter(
      (row) => row.sourceId === policy.targetSourceId && row.availableAt <= asOf,
    ),
  });
  const labels = decisions.map(({ decisionAt, snapshotId, indexSource }) => ({
    decisionAt,
    snapshotId,
    horizonSeconds: policy.horizonSeconds,
    ...labelBenchmarkMovement({
      replay: labelReplay,
      anchor: indexSource.available ? indexSource.latest : null,
      decisionAt,
      horizonSeconds: policy.horizonSeconds,
      asOf,
    }),
  }));
  const rows = [];
  const absorption = evaluateAbsorptionResponses({
    decisions,
    labels,
    asOf,
    provenance,
    onObservation: (row) => rows.push(row),
  });
  const implementation = await getResearchImplementation(
    fileURLToPath(new URL('../../', import.meta.url)),
  );
  const archive = await createDirectionalArchive(values.output);
  try {
    for (const row of rows) await archive.append('observations.jsonl', row);
    await archive.finish({
      schemaVersion: 'absorption-recording-report-v1',
      provenance,
      startAt,
      endAt,
      asOf,
      sources,
      implementation,
      decisionSha256,
      absorption,
    });
  } catch (error) {
    await archive.abort();
    throw error;
  }
  console.log('Saved', path.join(values.output, 'report.json'));
};

run().catch((error) => {
  console.error('Absorption evaluation failed.', error.message);
  process.exitCode = 1;
});
