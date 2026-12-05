import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createMarketReplay } from '../../src/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils.js';
import { readMarketManifest, visitMarketSnapshots } from './frozenMarketPanel.mjs';

const hashJson = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// Replay the selected receipts retained in the Phase 1 market-only export. Compare the
// archived bar vintage, its isolated receipt prefix, and the history extended through
// the last decision. Labels, settlement records and the live database are unnecessary.
export const verifyMarketPanel = async (
  directory,
  createObserver,
  onDecision,
  { allMarketSources = false } = {},
) => {
  const observeArchive = createObserver();
  const observePrefix = createObserver();
  const observeExtended = createObserver();
  const manifest = await readMarketManifest(directory);
  const { lookbackMs, provenance, direction } = manifest.configuration;
  const replayOptions = { lookbackMs, provenance, freshnessMs: direction.freshnessMs };
  const decisions = [];
  const receipts = new Map();
  await visitMarketSnapshots(directory, manifest, (snapshot, snapshotId) => {
    const { decisionAt } = snapshot;
    const observations = allMarketSources
      ? [...snapshot.observations, ...snapshot.receiptOnlyObservations]
      : snapshot.observations.filter((row) => row.sourceId === 'coinbase-btc-usd');
    for (const row of observations) receipts.set(JSON.stringify(row), row);
    const issued = observeArchive(snapshot);
    const hash = hashJson(issued);
    const prefix = createMarketReplay({ ...replayOptions, observations }).asOf(decisionAt);
    assert.equal(hashJson(observePrefix(prefix)), hash, 'isolated receipt prefix at ' + decisionAt);
    decisions.push({ decisionAt, hash });
    onDecision(
      issued,
      allMarketSources
        ? {
            snapshotId,
            spotSource: snapshot.sources['coinbase-btc-usd'],
          }
        : undefined,
    );
  });
  const replay = createMarketReplay({ ...replayOptions, observations: [...receipts.values()] });
  for (const { decisionAt, hash } of decisions) {
    const extended = observeExtended(replay.asOf(decisionAt));
    assert.equal(hashJson(extended), hash, 'extended receipt history at ' + decisionAt);
  }
  const retainedObservations = {};
  if (allMarketSources) {
    for (const row of receipts.values()) {
      const kinds = (retainedObservations[row.sourceId] ??= {});
      kinds[row.kind] = (kinds[row.kind] ?? 0) + 1;
    }
  }
  return {
    datasetId: manifest.datasetId,
    decisions: decisions.length,
    uniqueMarketReceipts: receipts.size,
    ...(allMarketSources ? { retainedObservations } : {}),
    sha256: createHash('sha256')
      .update(decisions.map(({ hash }) => hash).join('\n'))
      .digest('hex'),
  };
};
