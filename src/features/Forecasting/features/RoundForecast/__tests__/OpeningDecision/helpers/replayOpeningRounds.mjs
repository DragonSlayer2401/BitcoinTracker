import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  readMarketManifest,
  readPanelFile,
  visitMarketSnapshots,
} from '../../../../../../../../scripts/research/frozenMarketPanel.mjs';
import { createChartForecastTracker } from '../../../../TechnicalForecast/utils/chartForecast.utils.js';
import { createTechnicalStructureTracker } from '../../../../TechnicalForecast/utils/technicalStructure.utils.js';
import {
  getCanonicalResearchJson,
  MAXIMUM_RESEARCH_INPUT_BYTES,
} from '@/services/research/research.validation';
import { getOpeningRound, createOpeningTechnical } from '../../../utils/roundOpening.utils.js';

// Retrospective issuance from frozen price prefixes. Archived checkpoint targets and
// outcome labels are inspected only after all technical originals have been serialized.
const replay = async (directory) => {
  const manifest = await readMarketManifest(directory);
  assert.equal(manifest.configuration.provenance, 'original-recording');
  assert.equal(manifest.configuration.direction.sourceId, 'cf-brti');
  const prices = createChartForecastTracker();
  const structures = createTechnicalStructureTracker();
  const openings = new Map();
  const hash = createHash('sha256');
  const encode = (technical) => getCanonicalResearchJson(technical, MAXIMUM_RESEARCH_INPUT_BYTES);
  const report = {
    datasetId: manifest.datasetId,
    cutoffs: 0,
    scheduledOpens: 0,
    technicalIssues: 0,
    primaryPaths: 0,
    exactAnchors: 0,
    identicalOpeningRetries: 0,
    laterObservationsPreservingOriginal: 0,
    missingAnchorReasons: {},
  };
  await visitMarketSnapshots(directory, manifest, (snapshot) => {
    report.cutoffs++;
    const issue = prices.observe({ snapshot, sourceId: 'cf-brti' });
    const structure = structures.observe(prices.getObservedPrices());
    const round = getOpeningRound(issue.decisionAt);
    const sample = { issue, observations: snapshot.observations };
    const technical = createOpeningTechnical(round, sample, structure);
    if (issue.decisionAt !== round.startsAt) {
      assert.equal(technical, null);
      const original = openings.get(round.expiresAt);
      if (original?.technical) {
        assert.equal(encode(original.technical), original.payload);
        report.laterObservationsPreservingOriginal++;
      }
      return;
    }
    report.scheduledOpens++;
    const payload = encode(technical);
    hash.update(payload).update('\n');
    openings.set(round.expiresAt, { technical, payload });
    if (!technical) return;
    report.technicalIssues++;
    assert.equal(encode(createOpeningTechnical(round, sample, structure)), payload);
    report.identicalOpeningRetries++;
    if (technical.pricePaths.primaryPathId) report.primaryPaths++;
    if (technical.anchorReceipt) report.exactAnchors++;
    else {
      const reason = technical.dataQuality.anchorReceiptReason;
      report.missingAnchorReasons[reason] = (report.missingAnchorReasons[reason] ?? 0) + 1;
    }
  });
  const archived = await readPanelFile(directory, manifest, 'settlement-panel.jsonl');
  const checkpoints = archived
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((row) => JSON.parse(row))
    .filter((row) => openings.has(row.expiresAt));
  // These archives identify the old checkpoint's target and outcome. They do not
  // establish when a complete verified market specification reached an opening issuer.
  assert(checkpoints.every((row) => !row.specification && !row.contract?.specification));
  return {
    ...report,
    archivedCheckpointRows: checkpoints.length,
    archivedRoundsWithTarget: new Set(
      checkpoints.filter((row) => row.target != null).map((row) => row.expiresAt),
    ).size,
    archivedRoundsWithOutcome: new Set(
      checkpoints.filter((row) => row.outcome != null).map((row) => row.expiresAt),
    ).size,
    technicalSha256: hash.digest('hex'),
  };
};

const directories = process.argv.slice(2);
if (!directories.length) throw new Error('Supply a frozen original BRTI panel directory.');
for (const directory of directories) console.log(JSON.stringify(await replay(directory)));
