import { analyzeMarketStructure } from '../../src/features/Forecasting/features/TechnicalForecast/utils/marketStructure.utils.js';
import { verifyMarketPanel } from './verify-market-panel.mjs';

const verifyPanel = async (directory) => {
  const coverage = new Map();
  const { sha256, ...panel } = await verifyMarketPanel(
    directory,
    () => analyzeMarketStructure,
    (issued) => {
      for (const frame of issued.timeframes) {
        const { intervalSeconds, regime } = frame;
        const stats = coverage.get(intervalSeconds) ?? {
          intervalSeconds,
          observed: 0,
          warmed: 0,
          withConfirmedPivot: 0,
          withZones: 0,
          descriptors: {},
        };
        stats.observed += Number(frame.status === 'observed');
        stats.warmed += Number(Boolean(regime?.measurements));
        stats.withConfirmedPivot += Number(
          frame.swings?.pivots.some((pivot) => pivot.status === 'confirmed') ?? false,
        );
        stats.withZones += Number(Boolean(frame.levels?.zones.length));
        if (regime?.measurements) {
          for (const label of regime.descriptors)
            stats.descriptors[label] = (stats.descriptors[label] ?? 0) + 1;
        }
        coverage.set(intervalSeconds, stats);
      }
    },
  );
  return { ...panel, structureSha256: sha256, coverage: [...coverage.values()] };
};

const directories = process.argv.slice(2);
if (!directories.length) throw new Error('Pass one or more frozen Phase 1 export directories.');
for (const directory of directories)
  console.log(JSON.stringify(await verifyPanel(directory), null, 2));
