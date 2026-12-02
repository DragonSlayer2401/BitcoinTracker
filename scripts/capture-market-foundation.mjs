import { parseArgs } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const help = `Record public Bitcoin market inputs in an owned, bounded local archive.
node scripts/capture-market-foundation.mjs record --source bybit-btcusdt|coinbase-btc-usd --directory data/market-raw --duration-seconds N [--max-bytes N] [--snapshot]

Bybit records public BTCUSDT trades, reported liquidations and ticker/open interest frames.
Coinbase records native BTC-USD minute candle responses and request/receipt times.
--snapshot prints the last pre-stop market snapshot from the live inputs. Retention is disabled.
`;
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    source: { type: 'string' },
    directory: { type: 'string' },
    'duration-seconds': { type: 'string' },
    'max-bytes': { type: 'string' },
    snapshot: { type: 'boolean' },
    help: { type: 'boolean' },
  },
});
if (values.help || !positionals.length) console.log(help);
else {
  const controller = new AbortController(),
    stop = () => controller.abort();
  try {
    if (
      positionals.length !== 1 ||
      positionals[0] !== 'record' ||
      !values.directory ||
      !/^\d+$/.test(values['duration-seconds']) ||
      (values['max-bytes'] != null && !/^\d+$/.test(values['max-bytes']))
    )
      throw new Error('Invalid capture arguments.');
    process.env.TSX_TSCONFIG_PATH = fileURLToPath(new URL('../jsconfig.json', import.meta.url));
    await import('tsx');
    const { recordMarketSource } =
      await import('../src/services/research/marketFoundation/marketRecording.service.js');
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    const manifest = await recordMarketSource({
      sourceId: values.source,
      directory: path.resolve(values.directory),
      durationMs: Number(values['duration-seconds']) * 1000,
      maxBytes: values['max-bytes'] == null ? undefined : Number(values['max-bytes']),
      signal: controller.signal,
      onSnapshot: values.snapshot ? (snapshot) => console.log(JSON.stringify(snapshot)) : undefined,
    });
    console.log(
      JSON.stringify({
        captureId: manifest.captureId,
        recordCount: manifest.recordCount,
        complete: manifest.complete,
        location: manifest.location,
      }),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}
