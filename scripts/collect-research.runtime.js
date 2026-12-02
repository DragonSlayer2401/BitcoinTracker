import { mkdir } from 'node:fs/promises';
import { readRoundExitBook } from '../src/services/research/roundMonitoring/roundPositionEvidence.service';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { createCollectorHealthService } from '../src/services/research/collectorHealth.service';
import {
  createResearchRepository,
  getResearchDatabaseConfiguration,
} from '../src/services/research/research.repository';
import { createPaperTradingRepository } from '../src/services/research/paperTrading/paperTrading.repository';
import { createPaperTradingService } from '../src/services/research/paperTrading/paperTrading.service';
import { createTradingAdvisorRepository } from '../src/services/research/tradingAdvisor/tradingAdvisor.repository';
import { createConfiguredTradingAdvisorService } from '../src/services/research/tradingAdvisor/tradingAdvisor.service';
import { createTradingPolicyTrialRepository } from '../src/services/research/tradingAdvisor/tradingPolicyTrials.repository';
import { createAdvisorHistoryTrialRepository } from '../src/services/research/tradingAdvisor/advisorHistoryTrials.repository';
import { runResearchCollector } from '../src/features/ForecastResearch/features/EvidenceCollection/runResearchCollector';

export function parseCollectorOptions(args, projectRoot = process.cwd()) {
  const options = {
    once: false,
    paths: false,
    help: false,
    report: false,
    paperTrading: false,
    paperReport: false,
    tradingAdvisor: false,
    advisorReport: false,
    statePath: path.join(projectRoot, 'data/kalshi-collector-state.json'),
  };
  for (const argument of args) {
    if (argument === '--once') options.once = true;
    else if (argument === '--paths') options.paths = true;
    else if (argument === '--report') options.report = true;
    else if (argument === '--paper-trading') options.paperTrading = true;
    else if (argument === '--paper-report') options.paperReport = true;
    else if (argument === '--trading-advisor') options.tradingAdvisor = true;
    else if (argument === '--advisor-report') options.advisorReport = true;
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
  if (options.paths && (options.report || options.paperReport || options.advisorReport))
    throw new Error('--paths requires a collector observation.');
  if (
    Number(options.once) +
      Number(options.report) +
      Number(options.paperReport) +
      Number(options.advisorReport) >
      1 ||
    ((options.paperTrading || options.tradingAdvisor) &&
      (options.once || options.report || options.paperReport || options.advisorReport))
  )
    throw new Error(
      'Use --paper-trading and/or --trading-advisor for continuous collection, or a report option by itself.',
    );
  return options;
}

export async function runCollectorCommand(args) {
  const options = parseCollectorOptions(args);
  if (options.help) {
    console.log(
      '--paths prints a separate price path and settlement scenario report for the first computed assessment in each UTC minute.',
    );
    console.log(
      'Usage: pnpm research:collect [--once | --report | --paper-report | --advisor-report | --paper-trading --trading-advisor] [--state-file=data/kalshi-collector-state.json]\nRecords the first observed chart forecast for each active Kalshi contract minute and the verified official outcome. --once captures a single current observation. --report shows recent chart collection and heartbeat counts without opening market feeds. --paper-trading and --trading-advisor use chart settlement probabilities for simulated accounts. Their respective report flags read saved account results.',
    );
    return;
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  let client;
  try {
    const configuration = getResearchDatabaseConfiguration();
    if (configuration.mode === 'local-database')
      await mkdir(path.dirname(fileURLToPath(configuration.url)), { recursive: true });
    client = createClient(configuration);
    const repository = createResearchRepository({ client, mode: configuration.mode });
    const paperTradingService =
      options.paperTrading || options.paperReport
        ? createPaperTradingService({ repository: createPaperTradingRepository({ client }) })
        : null;
    const tradingAdvisorService =
      options.tradingAdvisor || options.advisorReport
        ? createConfiguredTradingAdvisorService({
            repository: createTradingAdvisorRepository({ client }),
            trialRepository: createTradingPolicyTrialRepository({ client }),
            historyTrialRepository: createAdvisorHistoryTrialRepository({ client }),
          })
        : null;
    if (options.advisorReport) {
      console.log(JSON.stringify(await tradingAdvisorService.getReport(), null, 2));
      return;
    }
    if (options.paperReport) {
      console.log(JSON.stringify(await paperTradingService.getReport(), null, 2));
      return;
    }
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
    await runResearchCollector({
      ...options,
      repository,
      loadExitBook: readRoundExitBook,
      signal: controller.signal,
      paperTradingService,
      tradingAdvisorService,
    });
  } catch (error) {
    if (!controller.signal.aborted) {
      console.error(`Collector stopped: ${error.message}`);
      process.exitCode = 1;
    }
  } finally {
    client?.close();
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}
