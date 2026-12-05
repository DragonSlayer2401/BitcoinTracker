import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnvFile } from 'node:process';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
process.chdir(projectRoot);
process.env.TSX_TSCONFIG_PATH = path.join(projectRoot, 'jsconfig.json');

try {
  for (const filename of ['.env.local', '.env']) {
    try {
      loadEnvFile(path.join(projectRoot, filename));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  await import('tsx');
  const { fetchKalshiMarkets } = await import('../src/services/kalshi/kalshi.service.js');
  const { markets } = await fetchKalshiMarkets();
  console.log(`Kalshi contract access confirmed. Received ${markets.length} Bitcoin markets.`);
} catch {
  // Never print raw errors: environment parsing and transport errors can contain secrets.
  console.error('Unable to check Kalshi. Check .env.local syntax and use Node.js 24 or later.');
  process.exitCode = 1;
}
