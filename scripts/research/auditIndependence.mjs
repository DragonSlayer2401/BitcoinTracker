import { DatabaseSync } from 'node:sqlite';
import { parseArgs } from 'node:util';
import { readIndependenceEvidence } from '../../src/services/research/probabilistic/independence.repository.js';
import { auditIndependence } from '../../src/features/ForecastResearch/features/ProbabilisticLearning/utils/independenceAudit.utils.js';

const { values } = parseArgs({
  options: {
    database: { type: 'string', default: 'data/bitcoin-research.db' },
    cache: { type: 'string', default: 'data/coinbase-recovery-cache.db' },
    'as-of': { type: 'string' },
    details: { type: 'boolean' },
  },
});

// Keep the repository's evidence checks without initializing the app, applying
// migrations, refreshing labels, accessing feeds or starting a training worker.
const openSnapshot = (path) => {
  const db = new DatabaseSync(path, { readOnly: true });
  db.exec('PRAGMA query_only=ON; PRAGMA busy_timeout=3000; BEGIN');
  return {
    execute: ({ sql, args = [] }) => {
      const statement = db.prepare(sql);
      return { rows: Array.isArray(args) ? statement.all(...args) : statement.all(args) };
    },
    close: () => db.close(),
  };
};

const readSnapshot = async () => {
  const asOf = Number(values['as-of'] ?? Date.now());
  if (!Number.isSafeInteger(asOf) || asOf <= 0 || asOf > Date.now())
    throw new Error('Use a past UTC cutoff in milliseconds.');
  const research = openSnapshot(values.database);
  let cache;
  try {
    cache = values.cache === 'none' ? null : openSnapshot(values.cache);
    return await readIndependenceEvidence(research, cache, asOf);
  } finally {
    cache?.close();
    research.close();
  }
};

const evidence = await readSnapshot();
console.log(JSON.stringify(auditIndependence(evidence, values.details), null, 2));
