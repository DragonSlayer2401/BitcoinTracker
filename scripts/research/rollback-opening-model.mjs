import { parseArgs } from 'node:util';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { getResearchDatabaseConfiguration } from '../../src/services/research/research.repository.js';
import { getResearchWriteTransaction } from '../../src/services/research/research.connection.js';
import { rollbackOpeningModel } from '../../src/services/research/roundLearning/candidateLearning.repository.js';

const { values } = parseArgs({ options: { reason: { type: 'string' } } });
if (!values.reason?.trim())
  throw new Error('Supply --reason "why the incumbent should be restored".');
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
for (const filename of ['.env.local', '.env']) {
  try {
    loadEnvFile(filename);
  } catch (error) {
    if (error.code !== 'ENOENT')
      throw new Error('Unable to read recorder environment configuration.');
  }
}
const client = createClient(getResearchDatabaseConfiguration());
try {
  const tx = await getResearchWriteTransaction(client);
  try {
    const transition = await rollbackOpeningModel(tx, Date.now(), values.reason);
    await tx.commit();
    console.log(
      transition ? JSON.stringify(transition) : 'The incumbent already owns upcoming calls.',
    );
  } finally {
    tx.close();
  }
} finally {
  client.close();
}
