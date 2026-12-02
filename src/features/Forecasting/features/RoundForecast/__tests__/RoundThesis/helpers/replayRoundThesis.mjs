import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getCanonicalResearchJson } from '@/services/research/research.validation';
import {
  readMarketManifest,
  visitMarketSnapshots,
} from '../../../../../../../../scripts/research/frozenMarketPanel.mjs';
import { indexSeconds } from '../../../../../../../../scripts/research/chartMovementMetrics.mjs';
import { directionalBenchmarkPolicy } from '@/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils';
import { createChartForecastTracker } from '../../../../TechnicalForecast/utils/chartForecast.utils.js';
import { createTechnicalStructureTracker } from '../../../../TechnicalForecast/utils/technicalStructure.utils.js';
import { createPricePathForecast } from '../../../../TechnicalForecast/utils/pricePaths.utils.js';
import { createOpeningTechnical, getOpeningRound } from '../../../utils/roundOpening.utils.js';
import { assessRoundThesis } from '../../../utils/roundThesis.utils.js';

const increment = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

// Technical openings and their monitoring rows are reconstructed only from price prefixes.
// No receipt-dated market or fill is present in these original reference panels.
const replay = async (directory) => {
  const manifest = await readMarketManifest(directory);
  assert.equal(manifest.configuration.provenance, 'original-recording');
  assert.equal(manifest.configuration.direction.sourceId, 'cf-brti');
  const chart = createChartForecastTracker();
  const tracker = createTechnicalStructureTracker();
  const pending = new Map();
  const hash = createHash('sha256');
  const report = {
    datasetId: manifest.datasetId,
    cutoffs: 0,
    scheduledOpens: 0,
    technicalOpenings: 0,
    followups: 0,
    statuses: {},
    abstentions: {},
    contractDecisions: 0,
    orderedComparisons: 0,
    checkpoints: 0,
    checkpointExclusions: {},
    paired: 0,
    adverse: 0,
    warnings: 0,
    trueWarnings: 0,
    correctWarningsAndNonwarnings: 0,
    correctAlwaysNoWarning: 0,
  };
  let opening = null,
    previous = null;
  await visitMarketSnapshots(directory, manifest, (snapshot) => {
    const at = snapshot.decisionAt;
    report.cutoffs++;
    const matured = pending.get(at);
    if (matured) {
      pending.delete(at);
      const prices = indexSeconds(snapshot);
      const from = prices.get(matured.checkpoint),
        to = prices.get(matured.expiresAt);
      if (Number.isFinite(from) && Number.isFinite(to)) {
        const adverse = matured.direction === 'bullish' ? to < from : to > from;
        report.paired++;
        report.adverse += Number(adverse);
        report.warnings += Number(matured.warning);
        report.trueWarnings += Number(adverse && matured.warning);
        report.correctWarningsAndNonwarnings += Number(adverse === matured.warning);
        report.correctAlwaysNoWarning += Number(!adverse);
      } else increment(report.checkpointExclusions, 'missing_exact_price_at_label_vintage');
    }
    const issue = chart.observe({ snapshot, sourceId: 'cf-brti' });
    const observedPrices = chart.getObservedPrices();
    const structure = tracker.observe(observedPrices);
    const round = getOpeningRound(at);
    if (at === round.startsAt) {
      report.scheduledOpens++;
      const technical = createOpeningTechnical(
        round,
        { issue, observations: snapshot.observations },
        structure,
      );
      if (technical) report.technicalOpenings++;
      opening = { round, technical, technicalIssuedAt: at, decision: null };
      previous = null;
      return;
    }
    report.followups++;
    const pricePaths = createPricePathForecast(issue, structure, {
      remainingMs: round.expiresAt - at,
    });
    const result = assessRoundThesis({
      opening: opening?.round.key === round.key ? opening : null,
      issue,
      structure,
      pricePaths,
      pathSettlement: null,
      observedPrices,
      market: null,
      marketAvailableAt: null,
      observedAt: at,
      previous,
    });
    assert.equal(result.side, null);
    assert.equal(result.strongFailure, false);
    assert.equal(result.recovery.status, 'unavailable');
    increment(report.statuses, result.status);
    if (result.status === 'unavailable') increment(report.abstentions, result.reason);
    if (result.previousStatus) report.orderedComparisons++;
    hash.update(getCanonicalResearchJson(result)).update('\n');
    previous = result;
    if (at !== round.startsAt + 600_000) return;
    report.checkpoints++;
    if (result.status === 'unavailable') {
      increment(report.checkpointExclusions, result.reason);
      return;
    }
    pending.set(round.expiresAt + directionalBenchmarkPolicy.labelWaitMs, {
      checkpoint: at,
      expiresAt: round.expiresAt,
      direction: result.technicalDirection,
      warning: ['at-risk', 'invalidated'].includes(result.status),
    });
  });
  if (pending.size) report.checkpointExclusions.panel_ended_before_label_vintage = pending.size;
  return { ...report, monitoringSha256: hash.digest('hex') };
};
if (!process.argv[2]) throw Error('Supply a frozen BRTI panel directory.');
for (const directory of process.argv.slice(2)) console.log(JSON.stringify(await replay(directory)));
