import { mkdir } from 'node:fs/promises';
import { startRoundPressureCapture } from '../src/services/coinbase/roundPressure.service';
import { startSettlementFeed } from '../src/services/research/roundMonitoring/settlementFeed.service';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { createCollectorHealthService } from '../src/services/research/collectorHealth.service';
import {
  createResearchRepository,
  getResearchDatabaseConfiguration,
} from '../src/services/research/research.repository';
import { runResearchCollector } from '../src/features/ForecastResearch/features/EvidenceCollection/runResearchCollector';

export function parseCollectorOptions(args, projectRoot = process.cwd()) {
  const options = {
    once: false,
    paths: false,
    help: false,
    report: false,
    statePath: path.join(projectRoot, 'data/kalshi-collector-state.json'),
  };
  for (const argument of args) {
    if (argument === '--once') options.once = true;
    else if (argument === '--paths') options.paths = true;
    else if (argument === '--report') options.report = true;
    else if (argument === '--help') options.help = true;
    else if (argument.startsWith('--state-file=')) {
      const selected = path.resolve(projectRoot, argument.slice('--state-file='.length));
      const relative = path.relative(path.join(projectRoot, 'data'), selected);
      if (
        !relative ||
        relative.startsWith('..') ||
        path.isAbsolute(relative) ||
        path.extname(selected) !== '.json'
      ) {
        throw new Error('--state-file must name a JSON file inside the project data directory.');
      }
      options.statePath = selected;
    } else throw new Error('Unknown collector option. Use --help for supported options.');
  }
  if (options.report && (options.paths || options.once))
    throw new Error('--report cannot be combined with --once or --paths.');
  return options;
}

export async function runCollectorCommand(args) {
  const options = parseCollectorOptions(args);
  if (options.help) {
    console.log(
      'pnpm research:collect [--once | --report] [--paths] [--state-file=data/kalshi-collector-state.json]\nRecords chart forecasts and official outcomes. --once captures one observation. --paths prints the price scenarios. --report shows collection and heartbeat counts.',
    );
    return;
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let client;
  let stopPressure;
  let stopSettlement;
  try {
    const configuration = getResearchDatabaseConfiguration();
    if (configuration.mode === 'local-database')
      await mkdir(path.dirname(fileURLToPath(configuration.url)), { recursive: true });
    client = createClient(configuration);
    const repository = createResearchRepository({ client, mode: configuration.mode });
    if (options.report) {
      console.log(
        JSON.stringify(
          await createCollectorHealthService(repository).getCollectorHealth(),
          null,
          2,
        ),
      );
      return;
    }
    if (!options.once) stopPressure = startRoundPressureCapture();
    if (!options.once) stopSettlement = startSettlementFeed();
    await runResearchCollector({
      ...options,
      repository,
      signal: controller.signal,
    });
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error(`Collector stopped: ${error.message}`);
      process.exitCode = 1;
    }
  } finally {
    stopPressure?.();
    stopSettlement?.();
    client?.close();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}
