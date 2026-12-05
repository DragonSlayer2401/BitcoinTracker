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
      Array.from({ length: 15 }, (_, i) => [
        end - (15 - i) * 60,
        50_000 + i,
        50_002 + i,
        50_000 + i,
        50_001 + i,
        10,
      ]),
    );
  }
  return new Response(null, { status: 503 });
};
