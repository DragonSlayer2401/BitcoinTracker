// @ts-check
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline';
import {
  directionalBenchmarkPolicy,
  validateMarketSnapshotSources,
} from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';

export const sha256 = (value) => createHash('sha256').update(value).digest('hex');

export const readMarketManifest = async (directory) => {
  const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
  const { datasetId, ...identity } = manifest;
  assert.equal(manifest.schemaVersion, 'market-foundation-manifest-v1');
  assert.equal(sha256(JSON.stringify(identity)), datasetId, 'Market manifest identity mismatch');
  assert.deepEqual(
    manifest.configuration?.direction,
    directionalBenchmarkPolicy,
    'Expected a Coinbase BTC-USD minute-price panel.',
  );
  return manifest;
};

export const readPanelFile = async (directory, manifest, name) => {
  const bytes = await readFile(path.join(directory, name));
  assert.equal(bytes.length, manifest.files[name].bytes, name + ' size mismatch');
  assert.equal(sha256(bytes), manifest.files[name].sha256, name + ' digest mismatch');
  return bytes.toString('utf8');
};

export const visitMarketSnapshots = async (directory, manifest, visit) => {
  const { startAt, endAt, lookbackMs, provenance, direction } = manifest.configuration;
  const stream = createReadStream(path.join(directory, 'market-snapshots.jsonl'));
  const digest = createHash('sha256');
  stream.on('data', (chunk) => digest.update(chunk));
  let nextDecision = startAt;
  try {
    for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
      const snapshot = JSON.parse(line);
      assert.equal(snapshot.decisionAt, nextDecision);
      assert.equal(snapshot.lookbackMs, lookbackMs);
      assert.equal(snapshot.provenance, provenance);
      validateMarketSnapshotSources(snapshot);
      await visit(snapshot, sha256(line));
      nextDecision += direction.gridMs;
    }
  } finally {
    stream.destroy();
  }
  const expected = manifest.files['market-snapshots.jsonl'];
  assert.equal(stream.bytesRead, expected.bytes);
  assert.equal(digest.digest('hex'), expected.sha256);
  assert.equal(nextDecision - direction.gridMs, endAt);
};
