// @ts-check
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  backtestProtocol,
  buildBacktestSchedule,
} from '../../src/features/ForecastResearch/features/Backtesting/utils/backtestProtocol.utils.js';
import { createDirectionalArchive } from './directionalArchive.mjs';
import { sha256 } from './frozenMarketPanel.mjs';
import { readPhase8DirectionalEvidence } from './phase8DirectionalEvidence.mjs';
import { benchmarkPhase8Replay, replayPanels } from './phase8Replay.mjs';
import { phase8SettlementSources, readPhase8Settlement } from './phase8Settlement.mjs';
import { getResearchImplementation } from './researchImplementation.mjs';

const help = `Run the Bitcoin Forecast V2 Phase 8A offline evidence checkpoint.

pnpm research:backtest --protocol [--registered-at UTC_TIMESTAMP]
pnpm research:backtest --artifacts DIRECTORY [--output NEW_DIRECTORY]
pnpm research:backtest --artifacts DIRECTORY --benchmark [--output NEW_DIRECTORY]

--protocol   Print the prospective evaluation rules and historical source pins without reading any panels.
--registered-at  Preview the fixed calendar for an explicit UTC registration time. This does not enroll a cohort.
--artifacts  Root containing the named, previously evaluated Phase 1, 5, 6 and 7 exports.
--benchmark  Time two pinned operational replays separately from historical scoring.
--output     Save report.json in a new directory. Otherwise print the report as JSON.
`;

const directionalReports = Object.freeze({
  'v2-phase5-verified': '24331bffd0b1906c8ec142e2aea8cbaa330e0c6c63be3695fb7ea701e5b3a0b9',
  'v2-phase5-empty-verified': '702c81e49c131509dab2bafc7c2b65ebe318aeb3eff91013b654770e892a4eee',
});

const protocolSha256 = sha256(JSON.stringify(backtestProtocol));
const sourcePins = { directionalReports, settlement: phase8SettlementSources, replayPanels };

const readHistoricalEvidence = async (root) => {
  const directional = {};
  for (const [name, expectedReportSha256] of Object.entries(directionalReports)) {
    directional[name] = await readPhase8DirectionalEvidence({
      directory: path.join(root, name),
      expectedReportSha256,
    });
  }
  const settlement = await readPhase8Settlement(root);
  const fittedArtifacts = new Set(
    Object.values(directional).flatMap((panel) =>
      panel.cohorts.map((cohort) => cohort.artifactId).filter(Boolean),
    ),
  );
  const pairedSettlementRows = settlement.shadowPanels.reduce(
    (total, panel) => total + panel.counts.pairedProbabilities,
    0,
  );
  return {
    schemaVersion: 'phase8-historical-evidence-v1',
    cohort: 'previously-examined-original-recordings',
    sourcePins,
    directional,
    settlement,
    decision: {
      disposition: 'collect-more',
      servedForecast: 'keep-incumbent',
      finalTestLooks: 0,
      frozenChallenger: null,
      featuresRemoved: [],
      historicalFittedArtifacts: fittedArtifacts.size,
      pairedSettlementRows,
      reasons: [
        ...(fittedArtifacts.size ? [] : ['no-supported-directional-artifact']),
        ...(pairedSettlementRows ? [] : ['no-paired-v2-settlement-probabilities']),
        'historical-panels-previously-examined',
      ],
    },
  };
};

const run = async () => {
  const { values } = parseArgs({
    options: {
      help: { type: 'boolean' },
      protocol: { type: 'boolean' },
      'registered-at': { type: 'string' },
      artifacts: { type: 'string' },
      benchmark: { type: 'boolean' },
      output: { type: 'string' },
    },
  });
  if (values.help) return console.log(help);
  if (values.protocol) {
    if (values.artifacts || values.benchmark || values.output)
      throw new Error('Protocol inspection accepts only --registered-at.');
    const timestamp = values['registered-at'];
    if (
      timestamp !== undefined &&
      (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(timestamp) ||
        !Number.isFinite(Date.parse(timestamp)) ||
        new Date(timestamp).toISOString() !== timestamp)
    )
      throw new Error('Use a UTC timestamp such as 2026-11-30T00:00:00.000Z.');
    const schedulePreview = timestamp ? buildBacktestSchedule(Date.parse(timestamp)) : null;
    return console.log(
      JSON.stringify(
        { protocolSha256, protocol: backtestProtocol, sourcePins, schedulePreview },
        null,
        2,
      ),
    );
  }
  if (values['registered-at'] !== undefined)
    throw new Error('--registered-at requires --protocol.');
  if (!values.artifacts) throw new Error('Supply --artifacts DIRECTORY or --protocol. See --help.');
  const evidence = values.benchmark
    ? await benchmarkPhase8Replay(values.artifacts)
    : await readHistoricalEvidence(values.artifacts);
  const report = {
    ...evidence,
    protocolVersion: backtestProtocol.version,
    protocolSha256,
    implementation: await getResearchImplementation(
      fileURLToPath(new URL('../../', import.meta.url)),
    ),
  };
  if (!values.output) return console.log(JSON.stringify(report));
  const archive = await createDirectionalArchive(values.output);
  try {
    await archive.finish(report);
  } catch (error) {
    await archive.abort();
    throw error;
  }
  console.log('Saved', path.join(values.output, 'report.json'));
};

run().catch((error) => {
  console.error('Phase 8 backtest failed.', error.message);
  process.exitCode = 1;
});
