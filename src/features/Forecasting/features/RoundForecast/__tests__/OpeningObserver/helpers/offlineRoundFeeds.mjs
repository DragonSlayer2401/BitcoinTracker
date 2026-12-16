import process from 'node:process';
import { syncBuiltinESMExports } from 'node:module';

// The real CLI locates the project's dotenv files even when launched from another
// directory. This subprocess uses only the fixture databases and market inputs.
process.loadEnvFile = () => {};
syncBuiltinESMExports();
const now = Number(process.env.TEST_ROUND_CLOCK);
Date.now = () => now;
globalThis.WebSocket = undefined;
globalThis.fetch = async (resource) => {
  const url = new URL(resource);
  if (
    url.origin === 'https://api.exchange.coinbase.com' &&
    url.pathname === '/products/BTC-USD/candles'
  ) {
    const end = Date.parse(url.searchParams.get('end')) / 1000;
    return Response.json(
      // Alternating high and low pivots form the same rising channel as patternFeeds.
      Array.from({ length: 60 }, (_, i) => [
        end - (60 - i) * 60,
        49_999 + i - (i % 10 === 6 ? 12 : 0),
        50_002 + i + (i % 10 === 1 ? 12 : 0),
        50_000 + i,
        50_001 + i,
        10,
      ]),
    );
  }
  return new Response(null, { status: 503 });
};
