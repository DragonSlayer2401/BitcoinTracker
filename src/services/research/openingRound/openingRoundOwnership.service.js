import 'server-only';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getResearchDatabaseConfiguration } from '../research.repository';

const retryMs = 1000;

// Resolve existing junctions even before SQLite has created the database file.
const canonicalWindowsPath = (filename) => {
  let parent = path.resolve(filename);
  for (;;) {
    try {
      return path.join(realpathSync.native(parent), path.relative(parent, filename)).toLowerCase();
    } catch (error) {
      if (error.code !== 'ENOENT' || path.dirname(parent) === parent) throw error;
      parent = path.dirname(parent);
    }
  }
};

const recorderPipe = () => {
  const url = new URL(getResearchDatabaseConfiguration().url);
  const identity =
    url.protocol === 'file:'
      ? canonicalWindowsPath(fileURLToPath(url))
      : url.hostname.toLowerCase() +
        (url.port && url.port !== '443' ? ':' + url.port : '') +
        url.pathname.replace(/\/+$/, '');
  const digest = createHash('sha256').update(identity).digest('hex');
  return '\\\\.\\pipe\\bitcointracker-round-recorder-' + digest;
};

const listen = (pipe, keepAlive) =>
  new Promise((resolve, reject) => {
    // The handle itself is the lock. Clients never exchange messages or retain a connection.
    const server = createServer((socket) => socket.destroy());
    server.once('error', reject);
    server.listen({ path: pipe, exclusive: true }, () => {
      server.removeListener('error', reject);
      if (!keepAlive) server.unref();
      resolve(server);
    });
  });

const close = (server) => new Promise((resolve) => server.close(resolve));

export const startOwnedRoundRecorder = ({ start, keepAlive = false }) => {
  if (process.platform !== 'win32') {
    if (keepAlive) throw new Error('The standalone round recorder requires Windows.');
    return start();
  }
  const pipe = recorderPipe();
  let owner;
  let stopWork;
  let retry;
  let attempt;
  let shutdown;
  let stopped = false;
  let lastError;

  const acquire = async () => {
    let server;
    try {
      server = await listen(pipe, keepAlive);
      if (stopped) {
        await close(server);
        return;
      }
      stopWork = start();
      owner = server;
    } catch (error) {
      if (server) await close(server);
      if (stopped) return;
      if (error.code !== 'EADDRINUSE' && lastError !== (error.code ?? 'START')) {
        lastError = error.code ?? 'START';
        console.error('Round recorder ownership failed. Retrying in one second.');
      }
      retry = setTimeout(begin, retryMs);
      if (!keepAlive) retry.unref();
    }
  };
  const begin = () => {
    if (!stopped) attempt = acquire();
  };
  begin();
  return () => {
    if (shutdown) return shutdown;
    stopped = true;
    clearTimeout(retry);
    shutdown = (async () => {
      await attempt;
      try {
        await stopWork?.();
      } finally {
        if (owner) await close(owner);
      }
    })();
    return shutdown;
  };
};
