import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { parseDecimalUnits } from '../../src/utils/fixedPoint.utils.js';
import { compareKalshiSettlementTotal } from '../../src/features/MarketData/utils/kalshi/marketSpecification.utils.js';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getResearchImplementation } from './researchImplementation.mjs';
import { chartForecastVersion } from '../../src/features/Forecasting/features/TechnicalForecast/utils/chartModelFeatures.utils.js';
import { createTechnicalStructureTracker } from '../../src/features/Forecasting/features/TechnicalForecast/utils/technicalStructure.utils.js';
import jStat from 'jstat';
import { readKalshiRecording } from '../../src/services/kalshi/recording/kalshiRecording.repository.js';
import {
  parseKalshiBenchmark,
  parseKalshiMarket,
  parseKalshiSeries,
} from '../../src/services/kalshi/kalshi.validation.js';
import {
  getKalshiOutcome,
  isKalshiContract,
  isSameKalshiContract,
} from '../../src/features/MarketData/utils/kalshi/contract.utils.js';
import {
  assessLivePricePaths,
  createLiveChartSession,
  projectLiveChartContract,
} from '../../src/features/Forecasting/features/LiveEstimates/utils/liveChartForecast.utils.js';
import {
  selectRecordedBrtiObservations,
  selectSettlementSlots,
} from '../../src/features/Forecasting/features/LiveEstimates/utils/kalshi/settlementEvidence.utils.js';
import { readMarketManifest, readPanelFile } from './frozenMarketPanel.mjs';
import { createChartTrainingArchive } from './chartTrainingArchive.mjs';
import { summarizeChartSettlement } from './chartSettlementScores.mjs';

const second = 1000;
const minute = 60_000;
const digestFile = async (file) => {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
};

// Retain all eligible inputs in capture order. The replay consumes only the receipt prefix.
// Outcomes and crossing verification are joined after all forecasts have been frozen.
export const readSettlementCapture = async (file) => {
  const manifests = [];
  const inputs = [];
  const sha256 = await digestFile(file);
  let previous = 0;
  const source = readKalshiRecording(file, {
    onManifest: (value) => {
      manifests.push(value);
    },
  });
  for await (const {
    input,
  } of /** @type {AsyncIterable<{input:{receivedAt:number,kind:string,rawPayload:unknown}}>} */ (
    /** @type {unknown} */ (source)
  )) {
    assert(
      Number.isSafeInteger(input.receivedAt) && input.receivedAt >= previous,
      'Nonmonotone capture clock',
    );
    previous = input.receivedAt;
    if (['benchmark-rest', 'series', 'market', 'market-page'].includes(input.kind))
      inputs.push(input);
  }
  assert.equal(manifests.length, 1, 'Missing native manifest');
  const [manifest] = manifests;
  assert.equal(await digestFile(file), sha256, 'Capture changed during replay');
  return {
    captureId: manifest.captureId,
    startAt: manifest.createdAt,
    endAt: manifest.closedAt,
    recordCount: manifest.recordCount,
    sha256,
    inputs,
  };
};

const benchmarkFeeds = (input) => {
  const raw =
    typeof input.rawPayload === 'string' ? JSON.parse(input.rawPayload) : input.rawPayload;
  const at = input.receivedAt;
  return {
    presentationBenchmark: parseKalshiBenchmark(raw, at),
    benchmarkAvailableAt: at,
    chartReferenceBatch: {
      receivedAt: at,
      serverTime: raw.data.serverTime ?? null,
      rows: raw.data.payload.filter((row) => row.time >= at - 90_000 && row.time <= at),
    },
  };
};
const sideAtLevel = (price, targetValue, halfway) => {
  const units = parseDecimalUnits(price, 18);
  if (units === null || units <= 0n) return null;
  const compared = compareKalshiSettlementTotal(60n * units, targetValue, halfway);
  return compared.reason ? null : Number(compared.localResult === 'YES');
};
const currentMarket = (markets, cutoff) =>
  [...markets.values()].find(
    (m) =>
      isKalshiContract(m) &&
      ['open', 'active'].includes(m.status) &&
      m.receivedAt <= cutoff &&
      cutoff - m.receivedAt <= minute &&
      m.startsAt <= cutoff &&
      cutoff < m.expiresAt,
  ) ?? null;

// A driftless arithmetic Brownian price centered on the received index. Estimate variance
// from at most 900 uninterrupted one-second log returns ending at the anchor, minimum 60.
// Covariance of future prices at times i,j is proportional to min(i,j). Known slots are fixed.
export const getSettlementComparators = (sample, market, benchmark, cutoff) => {
  const empty = {
    anchor: null,
    anchorAt: null,
    currentSide: null,
    zeroDrift: null,
    volatilityReturns: 0,
  };
  const current = benchmark?.current;
  if (
    !current ||
    cutoff - current.time > 5000 ||
    current.time > cutoff ||
    benchmark.receivedAt > cutoff
  )
    return empty;
  const receipt = selectRecordedBrtiObservations({
    observations: sample.observations,
    asOf: cutoff,
    startAt: current.time,
    endAt: current.time,
  });
  if (
    receipt.reason ||
    receipt.knownSlots.length !== 1 ||
    Number(receipt.knownSlots[0].value) !== current.price
  )
    return empty;
  const slots = selectSettlementSlots({
    contract: market,
    asOf: cutoff,
    observations: sample.observations,
    provenance: 'original-recording',
    requireProvenance: true,
  });
  if (slots.knownSlots.length + slots.missingTimes.length + slots.futureTimes.length !== 60)
    return empty;
  const result = {
    ...empty,
    anchor: current.price,
    anchorAt: current.time,
    currentSide: sideAtLevel(
      receipt.knownSlots[0].value,
      market.specification.target.value,
      market.specification.rounding.halfway,
    ),
  };
  if (slots.status !== 'available' || slots.missingTimes.length || !slots.futureTimes.length)
    return result;
  const returns = [];
  const prices = benchmark.samples;
  for (let i = prices.length - 1; i > 0 && returns.length < 900; i--) {
    if (prices[i].time - prices[i - 1].time !== second) break;
    returns.push(Math.log(prices[i].price / prices[i - 1].price));
  }
  result.volatilityReturns = returns.length;
  if (returns.length < 60) return result;
  const avg = returns.reduce((a, b) => a + b, 0) / returns.length;
  const varLog = returns.reduce((a, b) => a + (b - avg) ** 2, 0) / (returns.length - 1);
  const times = slots.futureTimes.map((t) => (t - cutoff) / second);
  const varTime = times.reduce((s, t, i) => s + t * (2 * (times.length - 1 - i) + 1), 0);
  const sigma = (current.price * Math.sqrt(varLog * varTime)) / 60;
  if (!(sigma > 0)) return result;
  const mean =
    (slots.knownSlots.reduce((s, x) => s + Number(x.value), 0) + times.length * current.price) / 60;
  result.zeroDrift = jStat.normal.cdf((mean - market.target + 0.005) / sigma, 0, 1);
  return result;
};

const scoreableIncumbent = (row, market, cutoff) => {
  const pred = row?.predictions?.production;
  if (
    row?.ticker !== market.ticker ||
    row?.cutoffAt !== cutoff ||
    row?.issueAt !== cutoff ||
    row.target !== market.target ||
    row.expiresAt !== market.expiresAt ||
    !pred?.available ||
    pred.referenceSource !== 'cf-brti' ||
    !Number.isFinite(pred.probability) ||
    pred.probability < 0 ||
    pred.probability > 1 ||
    !/^[0-9a-f]{64}$/.test(row.eventContentHash ?? '')
  )
    return null;
  return {
    probabilityYes: pred.probability,
    modelVersion: pred.modelVersion ?? null,
    appliedModel: pred.modelUsed ?? null,
    eventId: row.eventId,
    contentHash: row.eventContentHash,
    anchorAt: row.predictions.currentSide?.referenceAt ?? null,
    anchorPrice: row.predictions.currentSide?.referencePrice ?? null,
  };
};

const projectReplayPricePaths = (sample, evidence, market) => {
  const { pathSettlement } = assessLivePricePaths(
    sample,
    evidence,
    market,
    market.receivedAt,
    false,
  );
  const { pathIssueId, primaryPathId, status, reason, scenarios, conditionalRecovery } =
    pathSettlement;
  return {
    pathIssueId,
    primaryPathId,
    status,
    reason,
    conditionalRecovery,
    primaryProjectedAverage:
      scenarios.find((row) => row.pathId === primaryPathId)?.projectedAverage ?? null,
    scenarios: scenarios.map(
      ({ pathId, projectedAverage, roundedAverage, conditionalResult, reason }) => ({
        pathId,
        projectedAverage,
        roundedAverage,
        conditionalResult,
        reason,
      }),
    ),
  };
};

export const replaySettlementCapture = (
  capture,
  archiveRows = [],
  { includePaths = false } = {},
) => {
  const { startAt, endAt, inputs, captureId } = capture;
  const clock = new Set();
  for (let t = Math.ceil(startAt / second) * second; t <= endAt; t += second) clock.add(t);
  const benchmarkTimes = new Set(
    inputs.filter((row) => row.kind === 'benchmark-rest').map((row) => row.receivedAt),
  );
  for (const t of benchmarkTimes) clock.add(t);
  const checkpoints = archiveRows.filter(
    (row) => Number.isSafeInteger(row.cutoffAt) && row.cutoffAt >= startAt && row.cutoffAt <= endAt,
  );
  for (const row of checkpoints) clock.add(row.cutoffAt);
  const observe = createLiveChartSession();
  const observeArchived = checkpoints.length ? createLiveChartSession() : null;
  const structure = includePaths ? createTechnicalStructureTracker() : null;
  const archivedStructure =
    includePaths && checkpoints.length ? createTechnicalStructureTracker() : null;
  let discovered = null;
  const markets = new Map();
  const final = new Map();
  const labels = new Map();
  const truth = new Map();
  const rows = [];
  let series = null,
    feeds = {},
    offset = 0;
  const minutes = new Set();
  const observeContracts = (raw, input) => {
    if (!series) return;
    const page =
      input.kind === 'market-page'
        ? new URL(input.resourcePath, 'https://capture.invalid').searchParams
        : null;
    if (page?.get('status') === 'open' && !page.has('cursor')) discovered = new Map();
    const items = page ? raw.markets : [raw.market ?? raw];
    for (const item of items) {
      const market = parseKalshiMarket(item, series, input.receivedAt);
      const outcome = getKalshiOutcome(market, input.receivedAt);
      if (outcome) {
        const earlier = labels.get(market.ticker);
        if (
          earlier &&
          (earlier.result !== outcome.result ||
            earlier.observedPrice !== outcome.observedPrice ||
            !isSameKalshiContract(final.get(market.ticker), market))
        )
          throw new Error('Conflicting final outcomes for ' + market.ticker);
        labels.set(market.ticker, outcome);
        final.set(market.ticker, market);
      }
      if (page && discovered) discovered.set(market.ticker, market);
    }
    if (page?.get('status') === 'unopened' && !raw.cursor && discovered) {
      markets.clear();
      for (const [ticker, market] of discovered) markets.set(ticker, market);
      discovered = null;
    }
  };
  const ingest = (input) => {
    if (input.kind === 'benchmark-rest') {
      feeds = benchmarkFeeds(input);
      // Track realized crossings separately using first available unamended source readings.
      // Missing/repeat/conflicting source seconds censor the crossing rather than filling a gap.
      for (const row of feeds.chartReferenceBatch.rows) {
        if (row.time % second || row.time > input.receivedAt) continue;
        const value = parseDecimalUnits(row.value, 18);
        if (row.repeatOfPreviousValue || row.amendTime != null || value === null || value <= 0n) {
          truth.set(row.time, null);
          continue;
        }
        if (!truth.has(row.time)) truth.set(row.time, row.value);
        else if (parseDecimalUnits(truth.get(row.time), 18) !== value) truth.set(row.time, null);
      }
    } else {
      const raw =
        typeof input.rawPayload === 'string' ? JSON.parse(input.rawPayload) : input.rawPayload;
      if (input.kind === 'series') {
        series = parseKalshiSeries(raw);
        discovered = null;
      } else observeContracts(raw, input);
    }
  };
  for (const cutoff of [...clock].sort((a, b) => a - b)) {
    while (offset < inputs.length && inputs[offset].receivedAt <= cutoff) ingest(inputs[offset++]);
    const market = currentMarket(markets, cutoff);
    // Warming on each original BRTI receipt also covers periods when no market was open.
    if (!market && !benchmarkTimes.has(cutoff)) continue;
    const normalTick = cutoff % second === 0 || benchmarkTimes.has(cutoff);
    const sample = normalTick ? observe({ now: cutoff, marketData: feeds }) : null;
    const archiveSample = observeArchived?.({ now: cutoff, marketData: feeds });
    const structureEvidence = sample && structure?.observe(observe.getObservedPrices());
    const archivedEvidence =
      archiveSample && archivedStructure?.observe(observeArchived.getObservedPrices());
    if (!market) continue;
    const tags = [];
    const key = market.ticker + '|' + Math.floor(cutoff / minute);
    if (cutoff % second === 0 && !minutes.has(key)) {
      tags.push('collectorMinute');
      minutes.add(key);
    }
    if (benchmarkTimes.has(cutoff)) tags.push('benchmarkReceipt');
    const archived = checkpoints.find(
      (row) => row.cutoffAt === cutoff && row.ticker === market.ticker,
    );
    if (archived) tags.push('archivedCheckpoint');
    if (!tags.length) continue;
    const issued = sample ?? archiveSample;
    const p = projectLiveChartContract(issued, market, market.receivedAt, false);
    const comparisons = getSettlementComparators(
      issued,
      market,
      feeds.presentationBenchmark,
      cutoff,
    );
    rows.push({
      result: null,
      crossing: null,
      captureId,
      ticker: market.ticker,
      contract: market,
      cutoff,
      expiresAt: market.expiresAt,
      target: market.target,
      tags,
      available: p.status === 'available',
      reason: p.reason,
      quality: p.quality,
      chartVersion: issued.issue.schemaVersion,
      projectorVersion: p.version,
      chartMode: p.chartMode,
      probabilityYes: p.probabilityYes,
      expectedSettlement: p.expectedSettlement,
      settlementInterval: p.settlementInterval,
      observedSlots: p.observedSampleCount,
      remainingSlots: p.futureSampleCount,
      missingElapsedSlots: p.missingElapsedSampleCount,
      ...(includePaths && {
        pricePaths: projectReplayPricePaths(
          issued,
          sample ? structureEvidence : archivedEvidence,
          market,
        ),
      }),
      ...comparisons,
      incumbent: scoreableIncumbent(archived, market, cutoff),
    });
  }
  while (offset < inputs.length) ingest(inputs[offset++]);
  for (const row of rows) {
    const market = final.get(row.ticker);
    row.result =
      market && isSameKalshiContract(market, row.contract) ? labels.get(row.ticker) : null;
    const spec = row.contract.specification;
    delete row.contract;
    row.crossing = null;
    if (row.currentSide === null) continue;
    let censored = false;
    let first = null;
    // Require a continuous realized path from the issue anchor. If a crossing was already
    // in progress between that stale anchor and decision, it was not anticipated by this call.
    for (let t = row.anchorAt + second; t <= row.expiresAt; t += second) {
      const price = truth.get(t);
      const realizedSide = sideAtLevel(price, spec.target.value, spec.rounding.halfway);
      if (realizedSide === null) {
        censored = true;
        break;
      }
      if (realizedSide !== row.currentSide) {
        first = t;
        break;
      }
    }
    row.crossing = {
      status:
        first !== null
          ? first > row.cutoff
            ? 'observed'
            : 'before_decision'
          : censored
            ? 'censored'
            : 'none',
      at: first,
      seconds: first > row.cutoff ? (first - row.cutoff) / second : null,
    };
  }
  return {
    rows,
    summary: {
      captureId,
      sha256: capture.sha256,
      recordCount: capture.recordCount,
      startAt,
      endAt,
      benchmarkReceipts: benchmarkTimes.size,
      precloseTickers: [...new Set(rows.map((row) => row.ticker))],
      finalized: [...labels.values()],
      exactArchivedCutoffs: checkpoints.length,
    },
  };
};

const summarizePricePathSettlements = (rows) => {
  const statuses = {},
    reasons = {};
  for (const { pricePaths } of rows) {
    statuses[pricePaths.status] = (statuses[pricePaths.status] ?? 0) + 1;
    if (pricePaths.reason) reasons[pricePaths.reason] = (reasons[pricePaths.reason] ?? 0) + 1;
  }
  const withPrimary = rows.filter((row) => Number.isFinite(row.pricePaths.primaryProjectedAverage));
  const paired = withPrimary.filter((row) => row.result && Number.isFinite(row.expectedSettlement));
  const meanAbsoluteError = (prediction) =>
    paired.length
      ? paired.reduce((sum, row) => sum + Math.abs(prediction(row) - row.result.observedPrice), 0) /
        paired.length
      : null;
  return {
    observations: rows.length,
    distinctContracts: new Set(rows.map((row) => row.ticker)).size,
    statuses,
    reasons,
    scenarioCount: rows.reduce((sum, row) => sum + row.pricePaths.scenarios.length, 0),
    primaryAverageCount: withPrimary.length,
    paired: {
      observations: paired.length,
      tickers: [...new Set(paired.map((row) => row.ticker))],
      primaryMeanAbsoluteError: meanAbsoluteError((row) => row.pricePaths.primaryProjectedAverage),
      chartSettlementMeanAbsoluteError: meanAbsoluteError((row) => row.expectedSettlement),
    },
  };
};

const main = async (args) => {
  if (args.length === 1 && args[0] === '--help') {
    console.log(
      'Usage: pnpm research:evaluate-settlement --capture FILE.jsonl [--capture FILE.jsonl ...] [--archive-panel DIRECTORY ...] [--paths] [--output NEW_DIRECTORY]\nReads completed original native recordings with their manifest and directory marker. Replays the live heuristic chart and official closing-average rules on a one-second UTC clock plus actual REST receipts. Reports first observed contract-minute ticks, REST arrivals and exact archived checkpoints separately. Uses fresh same-index current side (hard call only) and driftless correlated volatility estimated from past consecutive index seconds. Scores verified final results only. Optional original market-foundation panels must pass their digests; only stored probabilities at identical decision times, target, close and ticker are compared. Add --paths for technical path scenarios, conditional recovery and paired closing-average errors against the same verified settlements. Without --output the report goes to stdout. Existing output directories are refused.',
    );
    return;
  }
  const captures = [],
    panels = [];
  let output = null;
  let includePaths = false;
  for (let i = 0; i < args.length; i++) {
    const option = args[i];
    if (option === '--paths') {
      includePaths = true;
      continue;
    }
    const value = args[++i];
    assert(value && !value.startsWith('--'), 'Missing argument');
    if (option === '--capture') captures.push(value);
    else if (option === '--archive-panel') panels.push(value);
    else if (option === '--output') output = value;
    else throw new Error('Unknown replay option: ' + option);
  }
  assert(captures.length > 0, 'Supply --capture with a completed native JSONL recording');
  const archiveRows = [],
    panelIds = [];
  for (const panel of panels) {
    const manifest = await readMarketManifest(panel);
    assert.equal(manifest.configuration.provenance, 'original-recording');
    const file = await readPanelFile(panel, manifest, 'settlement-panel.jsonl');
    if (panelIds.includes(manifest.datasetId)) continue;
    for (const line of file.trim().split('\n').filter(Boolean)) {
      const row = JSON.parse(line);
      const existing = archiveRows.find(
        (old) =>
          old.ticker === row.ticker && old.cutoffAt === row.cutoffAt && row.cutoffAt !== null,
      );
      if (existing) {
        assert.deepEqual(existing, row, 'Conflicting archived checkpoint');
        continue;
      }
      archiveRows.push(row);
    }
    panelIds.push(manifest.datasetId);
  }
  const observations = [],
    capturesUsed = [],
    seen = new Map();
  for (const filename of captures) {
    const capture = await readSettlementCapture(filename);
    if (seen.has(capture.captureId)) {
      assert.equal(seen.get(capture.captureId), capture.sha256, 'Capture identity conflict');
      continue;
    }
    seen.set(capture.captureId, capture.sha256);
    const replay = replaySettlementCapture(capture, archiveRows, { includePaths });
    observations.push(...replay.rows);
    capturesUsed.push(replay.summary);
  }
  const keys = observations.map((row) => row.ticker + '|' + row.cutoff);
  assert.equal(
    keys.length,
    new Set(keys).size,
    'Overlapping captures contain the same contract and decision cutoff',
  );
  // A restart can produce another first tick in the same minute. Keep the earliest
  // observed opportunity across files, even when that issue abstained.
  const minuteKey = (row) => row.ticker + '|' + Math.floor(row.cutoff / minute);
  const earliest = new Map();
  for (const row of observations) {
    if (row.tags.includes('collectorMinute')) {
      const key = minuteKey(row);
      earliest.set(key, Math.min(earliest.get(key) ?? Infinity, row.cutoff));
    }
  }
  const rows = observations.filter((row) => {
    if (row.tags.includes('collectorMinute') && earliest.get(minuteKey(row)) !== row.cutoff) {
      row.tags = row.tags.filter((tag) => tag !== 'collectorMinute');
    }
    return row.tags.length > 0;
  });
  const report = {
    version: 'chart-settlement-validation-v1',
    chartVersion: chartForecastVersion,
    projectorVersions: [...new Set(rows.map((row) => row.projectorVersion))],
    implementation: await getResearchImplementation(
      fileURLToPath(new URL('../../', import.meta.url)),
    ),
    captures: capturesUsed,
    archivePanelIds: panelIds,
    model: 'heuristic',
    clock: 'UTC one-second with original REST arrival and archived decision cutoffs',
    comparator:
      'zero drift, arithmetic Brownian price with trailing consecutive 1s BRTI log variance (60–900 returns); fixed known slots plus correlated future observations',
    scores: summarizeChartSettlement(rows),
    ...(includePaths && { pricePaths: summarizePricePathSettlements(rows) }),
  };
  if (output) {
    const archive = await createChartTrainingArchive(path.resolve(output));
    try {
      for (const row of rows) await archive.append('decisions.jsonl', row);
      await archive.finish(report);
    } catch (error) {
      await archive.abort();
      throw error;
    }
  }
  console.log(JSON.stringify(report, null, 2));
};
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await main(process.argv.slice(2));
