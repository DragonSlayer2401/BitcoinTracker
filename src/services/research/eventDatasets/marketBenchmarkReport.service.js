import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { marketIntervals } from '@/features/MarketData/features/MarketSnapshots/utils/marketBars.utils';
import { createMarketReplay } from '@/features/MarketData/features/MarketSnapshots/utils/marketSnapshot.utils';
import {
  benchmarkMarketDecision,
  directionalBenchmarkPolicy,
  summarizeDirectionalBenchmarks,
  validateMarketGrid,
} from '@/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils';
import { getCanonicalResearchJson } from '../research.validation';

const canonical = (value) => getCanonicalResearchJson(value, 128 * 1024 * 1024);
const hash = (value) => createHash('sha256').update(value).digest('hex');

const createBarCoverage = () =>
  [
    ['cf-brti', 'index-seconds'],
    ['coinbase-btc-usd', 'native-minutes'],
    ['coinbase-btc-usd', 'executions'],
    ['bybit-btcusdt', 'executions'],
  ].flatMap(([sourceId, construction]) =>
    marketIntervals.map((intervalSeconds) => ({
      sourceId,
      construction,
      intervalSeconds,
      scheduled: 0,
      withHistory: 0,
      withPartialBars: 0,
      withFormingBars: 0,
      withCurrentCompleteBar: 0,
      maxConsecutiveCompleteBars: 0,
      unsupportedReason:
        sourceId === 'bybit-btcusdt'
          ? 'trade-continuity-unverified'
          : construction === 'native-minutes' && intervalSeconds < 60
            ? 'below-native-resolution'
            : null,
    })),
  );

const countBarCoverage = (coverage, snapshot) => {
  for (const cohort of coverage) {
    const { sourceId, construction, intervalSeconds } = cohort;
    const matches = (bar) => bar.sourceId === sourceId && bar.construction === construction;
    const bars = snapshot.bars[intervalSeconds].filter(matches);
    const warm = snapshot.quality.warmup[intervalSeconds].filter(matches);
    const consecutive = warm.reduce(
      (maximum, row) => Math.max(maximum, row.consecutiveCompleteBars),
      0,
    );
    cohort.scheduled++;
    cohort.withHistory += Number(bars.length > 0);
    cohort.withPartialBars += Number(bars.some((bar) => bar.state === 'partial'));
    cohort.withFormingBars += Number(bars.some((bar) => bar.state === 'forming'));
    cohort.withCurrentCompleteBar += Number(consecutive > 0);
    cohort.maxConsecutiveCompleteBars = Math.max(cohort.maxConsecutiveCompleteBars, consecutive);
  }
};

// Stream full snapshots to avoid retaining an entire day of overlapping histories in memory.
// A directory becomes a complete export only after its manifest has been written.
const createReportFiles = (directory) => {
  const files = new Map();
  if (directory) mkdirSync(directory);
  const append = (name, json) => {
    if (!files.has(name))
      files.set(name, {
        hash: createHash('sha256'),
        bytes: 0,
        descriptor: directory ? openSync(path.join(directory, name), 'wx', 0o600) : null,
      });
    const file = files.get(name);
    file.hash.update(json);
    file.bytes += Buffer.byteLength(json);
    if (file.descriptor !== null) writeFileSync(file.descriptor, json);
  };
  return {
    append,
    finish: () =>
      Object.fromEntries(
        [...files].map(([name, file]) => [
          name,
          { sha256: file.hash.digest('hex'), bytes: file.bytes },
        ]),
      ),
    close: () => {
      for (const file of files.values()) if (file.descriptor !== null) closeSync(file.descriptor);
    },
  };
};

/** Freeze market inputs separately from forward labels and contract-scoped settlement calls. */
export const buildMarketBenchmarkReport = ({
  sources,
  settlement,
  startAt,
  endAt,
  asOf,
  implementation,
  directory = null,
  synthetic = false,
}) => {
  validateMarketGrid({ startAt, endAt, asOf });
  const provenance = synthetic ? 'synthetic-fixture' : 'original-recording';
  const replay = createMarketReplay({
    records: sources.records ?? [],
    observations: sources.events,
    provenance,
    freshnessMs: directionalBenchmarkPolicy.freshnessMs,
    lookbackMs: 3_600_000,
  });
  const files = createReportFiles(directory);
  const directionalRows = [];
  const barCoverage = createBarCoverage();
  const { rows: settlementRows, ...settlementQuality } = settlement;
  try {
    for (const name of [
      'market-snapshots.jsonl',
      'movement-calls.jsonl',
      'movement-labels.jsonl',
      'settlement-panel.jsonl',
    ])
      files.append(name, '');
    for (
      let decisionAt = startAt;
      decisionAt <= endAt;
      decisionAt += directionalBenchmarkPolicy.gridMs
    ) {
      const snapshot = replay.asOf(decisionAt);
      countBarCoverage(barCoverage, snapshot);
      const serialized = canonical(snapshot);
      const snapshotId = hash(serialized);
      files.append('market-snapshots.jsonl', serialized + '\n');
      const rows = benchmarkMarketDecision({ replay, snapshot, snapshotId, asOf });
      for (const { label, ...issued } of rows) {
        files.append('movement-calls.jsonl', canonical(issued) + '\n');
        files.append(
          'movement-labels.jsonl',
          canonical({
            snapshotId,
            decisionAt,
            horizonSeconds: issued.horizonSeconds,
            ...label,
          }) + '\n',
        );
      }
      directionalRows.push(...rows);
    }
    for (const row of settlementRows) files.append('settlement-panel.jsonl', canonical(row) + '\n');
    const quality = {
      sources: sources.sources,
      inventory: sources.inventory,
      issues: sources.issues,
      barCoverage,
      movement: summarizeDirectionalBenchmarks(directionalRows),
      settlement: settlementQuality,
    };
    files.append('quality.json', canonical(quality) + '\n');
    const identity = {
      schemaVersion: 'market-foundation-manifest-v1',
      implementation,
      configuration: {
        startAt,
        endAt,
        asOf,
        provenance,
        lookbackMs: 3_600_000,
        direction: directionalBenchmarkPolicy,
      },
      files: files.finish(),
    };
    const manifest = { ...identity, datasetId: hash(canonical(identity)) };
    if (directory)
      writeFileSync(path.join(directory, 'manifest.json'), canonical(manifest) + '\n', {
        flag: 'wx',
        mode: 0o600,
      });
    return { manifest, quality };
  } finally {
    files.close();
  }
};
