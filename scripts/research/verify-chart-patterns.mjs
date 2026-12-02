import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createChartPatternTracker } from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartPatterns.utils.js';
import { verifyMarketPanel } from './verify-market-panel.mjs';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { output: { type: 'string' } },
});
if (positionals.length !== 1)
  throw new Error('Pass one frozen Phase 1 export directory and optionally --output NEW.jsonl.');
const records = new Map();
const eventCounts = {};
const lines = [];
let decisionsWithPatterns = 0;
let decisionsWithOpposingBiases = 0;
const panel = await verifyMarketPanel(
  positionals[0],
  () => createChartPatternTracker().observe,
  (issued) => {
    if (values.output) lines.push(JSON.stringify(issued));
    decisionsWithPatterns += Number(issued.formations.length > 0);
    decisionsWithOpposingBiases += Number(
      issued.overlapGroups.some((group) => group.opposingBiases),
    );
    for (const pattern of issued.formations) {
      records.set(pattern.id, pattern);
      for (const event of pattern.transitions) {
        if (event.decisionAt === issued.decisionAt)
          eventCounts[event.reason] = (eventCounts[event.reason] ?? 0) + 1;
      }
    }
  },
);
const countBy = (key) => {
  const counts = {};
  for (const record of records.values()) counts[record[key]] = (counts[record[key]] ?? 0) + 1;
  return counts;
};
if (values.output) await writeFile(values.output, lines.join('\n') + '\n', { flag: 'wx' });
console.log(
  JSON.stringify(
    {
      ...panel,
      decisionsWithPatterns,
      decisionsWithOpposingBiases,
      distinctFormations: records.size,
      types: countBy('type'),
      lastObservedStates: countBy('state'),
      eventCounts,
    },
    null,
    2,
  ),
);
