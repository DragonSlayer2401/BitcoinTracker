/** @jest-environment node */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createKalshiIngestionState } from '@/services/kalshi/ingestion/kalshiIngestionState.utils';
import { createKalshiRecordingStore } from '@/services/kalshi/recording/kalshiRecording.repository';
import { recordMarketSource } from '@/services/research/marketFoundation/marketRecording.service';

const startAt = Date.UTC(2026, 0, 1, 12);
const minute = 60_000;
const futures = 'bybit-btcusdt';
const spot = 'coinbase-btc-usd';
const configuration = { freshnessMs: 5000 };
const iso = (at) => new Date(at).toISOString();

const recordSelling = (root) => {
  let now = startAt - 40_000;
  const stop = new AbortController();
  return recordMarketSource({
    directory: path.join(root, 'market-raw'),
    sourceId: futures,
    now: () => now,
    durationMs: 180_000,
    signal: stop.signal,
    createStream: ({ onCapture }) => ({
      start: () => {
        onCapture({ kind: 'connected', receivedAt: now });
        for (const [index, seconds] of [-32, -28, -20, -12, -4, -1].entries()) {
          const time = startAt + seconds * 1000;
          now = time + 5;
          const trade = { s: 'BTCUSDT', T: time, p: '101', v: '2', S: 'Sell', i: String(index) };
          onCapture({
            kind: 'frame',
            receivedAt: now,
            subscribed: true,
            accepted: true,
            payload: JSON.stringify({
              topic: 'publicTrade.BTCUSDT',
              type: 'snapshot',
              ts: time,
              data: [trade],
            }),
          });
        }
        now = startAt + 2 * minute;
        stop.abort();
      },
      stop: () => {},
    }),
  });
};

const reference = (eventAt, receivedAt, value, amendment = {}) => ({
  kind: 'benchmark-rest',
  resourcePath: '/cfbenchmarks/values?id=BRTI',
  receivedAt,
  rawPayload: JSON.stringify({ data: { payload: [{ time: eventAt, value, ...amendment }] } }),
});

const recordIndex = async (root, state, readings) => {
  let now = readings[0].receivedAt;
  const writer = await createKalshiRecordingStore({
    directory: path.join(root, 'kalshi-market'),
    now: () => now,
  });
  const stop = { kind: 'capture-stopped', receivedAt: readings.at(-1).receivedAt + 1 };
  try {
    for (const [index, input] of [...readings, stop].entries()) {
      now = input.receivedAt;
      await writer.append({
        schemaVersion: 'kalshi-market-recording-v1',
        ordinal: index + 1,
        configuration,
        input,
        normalized: state.apply(input),
      });
    }
  } finally {
    await writer.close();
  }
};

const run = (root, output, asOf) =>
  execFileSync(
    process.execPath,
    [
      require.resolve('tsx/cli'),
      '--tsconfig',
      'jsconfig.json',
      '--conditions=react-server',
      'scripts/research/absorptionResponses.mjs',
      '--directory',
      root,
      '--start',
      iso(startAt),
      '--end',
      iso(startAt + minute),
      '--as-of',
      iso(asOf),
      '--output',
      path.join(root, output),
      '--synthetic',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' },
  );

it('replays raw receipts, preserves missing flow and scores only the matured BRTI vintage', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'bitcoin-absorption-'));
  const read = (output, file) => readFile(path.join(root, output, file), 'utf8');
  const endAt = startAt + minute;
  const asOf = endAt + 11 * minute;
  try {
    // A recording-only workflow must work even when the research database cannot be opened.
    const db = path.join(root, 'bitcoin-research.db');
    await writeFile(db, 'unrelated database');
    await recordSelling(root);
    const indexState = createKalshiIngestionState(configuration);
    await recordIndex(root, indexState, [
      reference(startAt - 1000, startAt - 995, '100'),
      reference(endAt, endAt + 5, '102'),
    ]);
    run(root, 'initial', asOf);
    const first = JSON.parse(await read('initial', 'report.json'));
    expect(first).toMatchObject({
      provenance: 'synthetic-fixture',
      startAt,
      endAt,
      asOf,
      decisionSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
      absorption: {
        labelCoverage: { scheduled: 2, scoredEndpoints: 1 },
        venues: {
          [spot]: { scheduled: 2, issuedCandidates: 0, scoredCandidates: 0 },
          [futures]: {
            scheduled: 2,
            issuedCandidates: 1,
            scoredCandidates: 1,
            byFlowQuality: { observed: { candidates: { bullish: 1, withDirection: 1 } } },
          },
        },
      },
    });
    expect(first.sources).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          archive: 'coinbase-spot',
          status: 'missing',
          reason: 'archive_absent',
        }),
        expect.objectContaining({
          archive: 'market-raw',
          status: 'verified',
          contentDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        }),
        expect.objectContaining({ archive: 'kalshi-market', status: 'verified', recordCount: 3 }),
      ]),
    );
    expect(JSON.stringify(first.sources)).not.toMatch(/sqlite/);
    const bytes = await read('initial', 'observations.jsonl');
    const rows = bytes
      .trimEnd()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(rows).toHaveLength(4);
    const candidate = rows.find((row) => row.status === 'candidate');
    expect(candidate).toMatchObject({
      decisionAt: startAt,
      venueId: futures,
      windowStartAt: startAt - 30_000,
      windowEndAt: startAt,
      direction: 'bullish',
      flowQuality: 'observed',
      imbalance: -1,
      halfImbalances: [-1, -1],
      venueChangeBps: 0,
      dueAt: endAt,
      revisionCutoff: endAt + 10 * minute,
      labelReason: null,
    });
    expect(candidate.signedLogReturnBps).toBeCloseTo(Math.log(102 / 100) * 10_000);
    expect(rows.filter((row) => row.venueId === spot).map((row) => row.status)).toEqual([
      'unavailable',
      'unavailable',
    ]);
    expect(rows.find((row) => row.venueId === futures && row.decisionAt === endAt)).toMatchObject({
      status: 'unavailable',
      pressureReason: expect.any(String),
      signedLogReturnBps: null,
    });

    const amendedAt = endAt + 1000;
    await recordIndex(root, indexState, [
      reference(endAt, amendedAt + 5, '98', { amendTime: amendedAt }),
    ]);
    run(root, 'amended', asOf);
    const revised = JSON.parse(await read('amended', 'report.json'));
    expect(revised.decisionSha256).toBe(first.decisionSha256);
    const cohort = revised.absorption.venues[futures].byFlowQuality.observed;
    expect(cohort.candidates).toMatchObject({ bullish: 1, withDirection: 0, againstDirection: 1 });
    expect(cohort.meanCandidateSignedLogReturnBps).toBeCloseTo(Math.log(98 / 100) * 10_000);

    run(root, 'immature', endAt + minute);
    const immature = JSON.parse(await read('immature', 'report.json'));
    expect(immature.decisionSha256).toBe(first.decisionSha256);
    expect(immature.absorption.labelCoverage.scoredEndpoints).toBe(0);
    expect(immature.absorption.venues[futures]).toMatchObject({
      issuedCandidates: 1,
      scoredCandidates: 0,
      byFlowQuality: { observed: { candidates: { unlabeled: 1 } } },
    });
    expect(() => run(root, 'initial', asOf)).toThrow(/EEXIST/);
    expect(await read('initial', 'observations.jsonl')).toBe(bytes);
    expect(() => run(root, 'future', Date.UTC(2100, 0, 1))).toThrow(
      /cutoff is still in the future/,
    );
    expect(await readFile(db, 'utf8')).toBe('unrelated database');
  } finally {
    if (
      path.dirname(path.resolve(root)) !== path.resolve(tmpdir()) ||
      !path.basename(root).startsWith('bitcoin-absorption-')
    )
      throw new Error('Unsafe fixture cleanup.');
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60_000);
