import { loadEnvFile } from 'node:process';
import { createClient } from '@libsql/client';
import { getResearchDatabaseConfiguration } from '../../src/services/research/research.repository.js';
import { reviewFeatures } from '../../src/services/research/featureIntelligence/featureReview.service.js';
const run = async () => {
  const [action = 'audit', extra] = process.argv.slice(2);
  if (extra || !['audit', 'train'].includes(action)) throw new Error('Use audit or train.');
  for (const filename of ['.env.local', '.env']) {
    try {
      loadEnvFile(filename);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const client = createClient(getResearchDatabaseConfiguration());
  try {
    return await reviewFeatures(client, action === 'train');
  } finally {
    client.close();
  }
};
try {
  console.log(JSON.stringify(await run(), null, 2));
} catch (error) {
  console.error(
    'Feature review failed.',
    error.message.startsWith('Use ')
      ? error.message
      : (error.code ?? 'Check evidence and model receipts.'),
  );
  process.exitCode = 1;
}
