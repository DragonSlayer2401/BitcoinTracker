import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { summarizeSettlementEvidence } from '../../src/features/ForecastResearch/features/Backtesting/utils/settlementEvidenceReview.utils.js';
import { sha256 } from './frozenMarketPanel.mjs';

const foundation = 'v2-phase1-covered';
const windows = [
  { folder: 'v2-phase7-final-sep16', role: 'previously-opened-phase5-holdout' },
  { folder: 'v2-phase7-final-sep17', role: 'retrospective-exact-cutoff-supplement' },
];

export const phase8SettlementSources = Object.freeze({
  'v2-phase1-covered/manifest.json':
    'dfa4576f9f8f19ff7a500e3790704119763db82108f6c071e27dd29a7934eb69',
  'v2-phase1-covered/quality.json':
    '63883d708672abd7d72b7318bd788ca1f6d8e0c23b6451389e66044261e803bd',
  'v2-phase1-covered/settlement-panel.jsonl':
    '93d3701b865289c6a2f0f020ebcfb7f321ccb80200ecd0a9f0dd80f8d802a3f1',
  'v2-phase7-final-sep16/report.json':
    '129c4838c2dab1a77bfa11b6eadf5e41f2189953626001c57d0226ba497d2d93',
  'v2-phase7-final-sep16/comparisons.jsonl':
    'a5f4976249dc250c43c4d498eec1259dfc05e0fc199f5a137f4ea154946c76a3',
  'v2-phase7-final-sep17/report.json':
    'aecca313b812693621f8e64107989ca4ecbf36edd589bc99fe2779aa4c7751e7',
  'v2-phase7-final-sep17/comparisons.jsonl':
    '1907173b241854d43fca00a0eec7d005000e962dfc61814ff59429a492607489',
});

const readPinned = async (root, relative) => {
  const bytes = await readFile(path.join(root, relative));
  assert.equal(sha256(bytes), phase8SettlementSources[relative], relative + ' digest mismatch');
  return bytes.toString('utf8');
};
const parseRows = (jsonl) =>
  jsonl
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line));
const scheduleKey = (row) => row.ticker + '/' + row.requestedAt;

const joinComparison = (checkpoint, comparison) => {
  assert.ok(
    checkpoint &&
      comparison.schemaVersion === 'settlement-shadow-comparison-v1' &&
      comparison.source === 'offline-replay' &&
      comparison.shadow.provenance === 'original-recording',
    'Unsupported or unmatched settlement comparison',
  );
  assert.deepEqual(
    [
      comparison.target,
      comparison.expiresAt,
      comparison.checkpointMinutes,
      comparison.cutoff,
      comparison.issueAt,
      comparison.incumbentForecastId,
      comparison.incumbentEventId,
      comparison.incumbentEventHash,
      comparison.incumbentSnapshotHash,
      comparison.incumbent,
    ],
    [
      checkpoint.target,
      checkpoint.expiresAt,
      checkpoint.checkpointMinutes,
      checkpoint.cutoffAt ?? checkpoint.requestedAt,
      checkpoint.issueAt,
      checkpoint.forecastId,
      checkpoint.eventId,
      checkpoint.eventContentHash,
      checkpoint.snapshotHash,
      checkpoint.predictions.production,
    ],
    'Shadow comparison differs from the frozen incumbent issue',
  );
  return { ...checkpoint, comparison };
};

const readShadow = async (root, checkpoints, { folder, role }, manifest) => {
  const [reportText, comparisonText] = await Promise.all([
    readPinned(root, folder + '/report.json'),
    readPinned(root, folder + '/comparisons.jsonl'),
  ]);
  const report = JSON.parse(reportText);
  assert.equal(report.schemaVersion, 'settlement-shadow-report-v1');
  assert.equal(report.provenance, manifest.configuration.provenance);
  assert.equal(report.asOf, manifest.configuration.asOf);
  assert.deepEqual(report.settlementPanelFile, manifest.files['settlement-panel.jsonl']);
  assert.equal(report.comparisonsSha256, phase8SettlementSources[folder + '/comparisons.jsonl']);
  const scheduled = checkpoints.filter(
    (row) => row.requestedAt >= report.startAt && row.requestedAt <= report.endAt,
  );
  const remaining = new Map(scheduled.map((row) => [scheduleKey(row), row]));
  assert.equal(remaining.size, scheduled.length, 'Duplicate frozen settlement checkpoint');
  const rows = parseRows(comparisonText).map((comparison) => {
    const key = scheduleKey(comparison);
    const row = joinComparison(remaining.get(key), comparison);
    remaining.delete(key);
    return row;
  });
  assert.equal(remaining.size, 0, 'Missing comparison for a scheduled settlement checkpoint');
  assert.equal(rows.length, report.counts.scheduled);
  return {
    window: {
      role,
      startAt: report.startAt,
      endAt: report.endAt,
      marketPanelId: report.marketPanelId,
      comparisonsSha256: report.comparisonsSha256,
    },
    rows,
  };
};

export const readPhase8Settlement = async (artifactRoot) => {
  const [manifestText, qualityText, panelText] = await Promise.all(
    ['manifest.json', 'quality.json', 'settlement-panel.jsonl'].map((file) =>
      readPinned(artifactRoot, foundation + '/' + file),
    ),
  );
  const manifest = JSON.parse(manifestText);
  const { settlement: phase1Summary } = JSON.parse(qualityText);
  const checkpoints = parseRows(panelText);
  assert.equal(phase1Summary.version, 'settlement-checkpoint-benchmarks-v1');
  assert.equal(phase1Summary.asOf, manifest.configuration.asOf);
  assert.equal(phase1Summary.counts.scheduled, checkpoints.length);
  assert.equal(
    new Set(checkpoints.map(scheduleKey)).size,
    checkpoints.length,
    'Duplicate baseline checkpoint',
  );
  const shadowPanels = await Promise.all(
    windows.map((window) => readShadow(artifactRoot, checkpoints, window, manifest)),
  );
  return summarizeSettlementEvidence({ checkpoints, phase1Summary, shadowPanels });
};
