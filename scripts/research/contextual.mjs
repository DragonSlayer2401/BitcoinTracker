import { loadEnvFile } from 'node:process';
import { createClient } from '@libsql/client';
import {
  createResearchRepository,
  getResearchDatabaseConfiguration,
} from '../../src/services/research/research.repository.js';
import { advanceContextLearning } from '../../src/services/research/contextual/contextTraining.repository.js';
import {
  readContextReport,
  replayContext,
} from '../../src/services/research/contextual/contextual.repository.js';
import { contextCheckpoints } from '../../src/features/ForecastResearch/features/ContextualLearning/utils/contextModels.config.js';

const run = async () => {
  const [action = 'report', start, checkpoint, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    (action === 'replay'
      ? !contextCheckpoints.includes(checkpoint) ||
        !/^\d{13}$/.test(start) ||
        Number(start) % 900000 !== 0
      : !['report', 'train'].includes(action) || start != null)
  )
    throw new Error('Use report, train or replay <round start in ms> <checkpoint>.');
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
      const review = await advanceContextLearning(client);
      // Run after publication, in this existing child process. An independent
      // reporting failure must never roll back or retry a successful fit.
      try {
        const { reviewFeatures } =
          await import('../../src/services/research/featureIntelligence/featureReview.service.js');
        await reviewFeatures(client, true);
      } catch {
        console.error('Feature review unavailable. Contextual learning completed.');
      }
      return review;
    }
    if (action === 'report')
      return (await readContextReport(client, Date.now())) ?? { status: 'awaiting_recorder' };
    if (
      !(await client.execute("SELECT 1 FROM sqlite_master WHERE name='contextual_snapshots'")).rows
        .length
    )
      return { status: 'unavailable' };
    return await replayContext(client, Number(start), checkpoint);
  } finally {
    client.close();
  }
};
try {
  console.log(JSON.stringify(await run(), null, 2));
} catch (error) {
  console.error(
    'Context research failed.',
    error.message.startsWith('Use ')
      ? error.message
      : (error.code ?? 'Check the receipt and storage configuration.'),
  );
  process.exitCode = 1;
}
