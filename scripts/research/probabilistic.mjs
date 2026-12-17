import { loadEnvFile } from 'node:process';
import { createClient } from '@libsql/client';
import {
  getResearchDatabaseConfiguration,
  createResearchRepository,
} from '../../src/services/research/research.repository.js';
import {
  getResearchWriteTransaction,
  getResearchReadTransaction,
} from '../../src/services/research/research.connection.js';
import {
  advanceLearning,
  readModelReport,
  rollbackProbabilisticModel,
} from '../../src/services/research/probabilistic/learning.repository.js';
import { auditTraining } from '../../src/services/research/probabilistic/audit.repository.js';
import { replayOpening } from '../../src/services/research/probabilistic/opening.repository.js';

const run = async () => {
  const [action, value, ...extra] = process.argv.slice(2);
  if (
    !['audit', 'report', 'train', 'replay', 'rollback'].includes(action) ||
    extra.length ||
    (action === 'replay' && (!/^\d{13}$/.test(value) || Number(value) % 900000 !== 0)) ||
    (action === 'rollback' && !value?.trim()) ||
    (['audit', 'report', 'train'].includes(action) && value !== undefined)
  )
    throw new Error(
      'Use audit, report, train, replay <round start in milliseconds>, or rollback "<reason>".',
    );
  for (const filename of ['.env.local', '.env']) {
    try {
      loadEnvFile(filename);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const client = createClient(getResearchDatabaseConfiguration());
  try {
    if (action === 'train') {
      await createResearchRepository({ client }).initialize();
      return await advanceLearning(client);
    }
    if (action === 'report') return await readModelReport(client, Date.now());
    const tx = await (
      action === 'rollback' ? getResearchWriteTransaction : getResearchReadTransaction
    )(client);
    try {
      const exists = (
        await tx.execute(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='probabilistic_openings'",
        )
      ).rows.length;
      if (!exists) return { status: 'no_original_receipt' };
      if (action === 'audit') return await auditTraining(tx, Date.now());
      if (action === 'replay') return await replayOpening(tx, Number(value));
      const transition = await rollbackProbabilisticModel(tx, Date.now(), value);
      await tx.commit();
      return transition ?? { status: 'no_active_candidate' };
    } finally {
      tx.close();
    }
  } finally {
    client.close();
  }
};
try {
  console.log(JSON.stringify(await run(), null, 2));
} catch (error) {
  console.error(
    'V3 research command failed.',
    error.message.startsWith('Use audit')
      ? error.message
      : (error.code ?? 'Check storage and receipt integrity.'),
  );
  process.exitCode = 1;
}
