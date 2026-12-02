// @ts-check
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { directionalBenchmarkPolicy } from '../../src/features/ForecastResearch/features/EventDatasets/utils/directionalBenchmarks.utils.js';
import {
  trainDirectionalCohort,
  evaluateDirectionalHoldout,
} from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalTraining.utils.js';
import { directionalSplitPolicy } from '../../src/features/ForecastResearch/features/DirectionalLearning/utils/directionalFolds.utils.js';
import {
  directionalLabelVersion,
  directionalFeatureVersion,
} from '../../src/features/Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import { forecastBitcoinDirection } from '../../src/features/Forecasting/features/TechnicalForecast/utils/directionalForecast.utils.js';
import {
  directionalModelVersion,
  directionalCalibrationVersion,
} from '../../src/features/Forecasting/features/TechnicalForecast/utils/directionalScoring.utils.js';
import { createDirectionalArchive } from './directionalArchive.mjs';
import { visitDirectionalExamples } from './directionalPanel.mjs';
import { readMarketManifest } from './frozenMarketPanel.mjs';
import { getResearchImplementation } from './researchImplementation.mjs';

const policy = directionalBenchmarkPolicy;
const help = `Fit and evaluate offline directional research cohorts from frozen Phase 1 exports.

pnpm research:directional-learning DEVELOPMENT_PANEL [DEVELOPMENT_PANEL ...] [options]
--holdout DIRECTORY       Later panel scored with each frozen model and paired baselines.
--label-database PATH     Optional stable, digest-matched SQLite source for second-by-second
                          path labels. Without it, path-dependent labels are censored.
--output NEW_DIRECTORY    Save separate as-of features, labels, external holdout forecasts
                          and a report containing model artifacts and evaluation results.
--json                    Print the complete report. Default prints coverage by horizon.
`;

const count = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

const collectPanels = async (panels, split, archive, content = null, holdoutFits = null) => {
  const cohorts = new Map(
    policy.horizons.map((horizon) => [
      horizon,
      {
        rows: [],
        firstFormations: new Set(),
        labelCoverage: { endpoints: {}, paths: {}, eventOpportunities: {} },
      },
    ]),
  );
  for (const panel of panels) {
    await visitDirectionalExamples(panel, async (example) => {
      const { features, label, momentumDisplacement, zeroDisplacement } = example;
      const cohort = cohorts.get(features.horizonSeconds);
      const { endpoints, paths, eventOpportunities } = cohort.labelCoverage;
      count(endpoints, label.reason ?? 'observed');
      count(paths, label.path.reason ?? 'complete');
      for (const event of label.events) {
        const counts = (eventOpportunities[event.type] ??= {});
        count(
          counts,
          event.status === 'observed'
            ? event.occurred
              ? 'occurred'
              : 'did-not-occur'
            : event.reason,
        );
      }
      if (content) content.update(JSON.stringify(example)).update('\n');
      if (archive) {
        await archive.append(split + '-features.jsonl', {
          features,
          momentumDisplacement,
          zeroDisplacement,
        });
        await archive.append(split + '-labels.jsonl', label);
        if (holdoutFits) {
          const fit = holdoutFits.get(features.horizonSeconds);
          await archive.append(
            'holdout-forecasts.jsonl',
            forecastBitcoinDirection(features, fit.artifact, fit.eventArtifact),
          );
          await archive.append('holdout-comparisons.jsonl', {
            decisionAt: features.decisionAt,
            horizonSeconds: features.horizonSeconds,
            snapshotId: features.snapshotId,
            zeroDisplacement,
            momentumDisplacement,
            ...fit.predictHoldout(features),
          });
        }
      }
      // Retain every selected-timeframe event opportunity for fitting and scoring.
      // The descriptive archive also needs the first issue of formations on other timeframes.
      const formations = label.formations.filter(({ id }) => !cohort.firstFormations.has(id));
      const firstIds = new Set(formations.map(({ id }) => id));
      const opportunityIds = new Set(features.eventOpportunities.map(({ id }) => id));
      for (const id of firstIds) cohort.firstFormations.add(id);
      const {
        evidence,
        objectives: _objectives,
        invalidations: _invalidations,
        ...modelInputs
      } = features;
      cohort.rows.push({
        ...modelInputs,
        // Preserve every vintage checked by inference while dropping the large formation history.
        evidence: evidence && {
          timeframe: evidence.timeframe,
          parent: evidence.parent,
          pressure: {
            spotHealth: evidence.pressure?.spotHealth,
            futuresHealth: evidence.pressure?.futuresHealth,
          },
        },
        labelVersion: label.labelVersion,
        displacement: label.displacement,
        labelAvailableAt: label.revisionCutoff,
        momentumDisplacement,
        formations,
        events: label.events.filter(
          ({ intervalSeconds, id }) =>
            (intervalSeconds === features.intervalSeconds && opportunityIds.has(id)) ||
            firstIds.has(id),
        ),
      });
    });
  }
  return cohorts;
};

const evaluatePanels = async (panels, holdoutPanel, archive) => {
  const implementation = await getResearchImplementation(
    fileURLToPath(new URL('../../', import.meta.url)),
  );
  const identity = {
    provenance: panels[0].manifest.configuration.provenance,
    featureVersion: directionalFeatureVersion,
    labelVersion: directionalLabelVersion,
    pathSource: panels[0].labelDatabase ? 'verified-sqlite-archive' : 'endpoint-export-only',
  };
  // Phase 1 manifests also identify settlement records. Hash only the development market
  // features, directional outcomes, baselines and policies into this dataset identity.
  const content = createHash('sha256').update(JSON.stringify(identity)).update('\n');
  const development = await collectPanels(panels, 'development', archive, content);
  const datasetId = content.digest('hex');
  const holdoutFits = new Map();
  const cohorts = policy.horizons.map((horizonSeconds) => {
    const { rows, labelCoverage } = development.get(horizonSeconds);
    const fit = trainDirectionalCohort({
      rows,
      horizonSeconds,
      datasetId,
      sourceId: policy.sourceId,
      instrument: policy.instrument,
      currency: policy.currency,
      featureVersion: identity.featureVersion,
      labelVersion: identity.labelVersion,
      provenance: identity.provenance,
    });
    const { artifact, eventArtifact, report } = fit;
    if (holdoutPanel) holdoutFits.set(horizonSeconds, fit);
    return {
      horizonSeconds,
      scheduled: rows.length,
      labeled: rows.filter((row) => Number.isFinite(row.displacement)).length,
      labelCoverage,
      artifact,
      eventArtifact,
      training: report,
      holdout: null,
      holdoutComparisons: null,
      holdoutLabelCoverage: null,
    };
  });
  development.clear();
  // All fits and calibration freeze before the external holdout supplies any inputs or outcomes.
  if (holdoutPanel) {
    const holdout = await collectPanels([holdoutPanel], 'holdout', archive, null, holdoutFits);
    for (const cohort of cohorts) {
      const { rows, labelCoverage } = holdout.get(cohort.horizonSeconds);
      cohort.holdoutComparisons = holdoutFits.get(cohort.horizonSeconds).evaluateHoldout(rows);
      cohort.holdout = evaluateDirectionalHoldout({ rows, artifact: cohort.artifact });
      cohort.holdoutLabelCoverage = labelCoverage;
    }
  }
  return {
    schemaVersion: 'directional-learning-report-v1',
    implementation,
    modelVersion: directionalModelVersion,
    calibrationVersion: directionalCalibrationVersion,
    datasetId,
    ...identity,
    panels: panels.map(({ manifest }) => manifest.datasetId),
    holdoutDatasetId: holdoutPanel?.manifest.datasetId ?? null,
    cohorts,
  };
};

const run = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      json: { type: 'boolean' },
      output: { type: 'string' },
      holdout: { type: 'string' },
      'label-database': { type: 'string' },
    },
  });
  if (values.help) return console.log(help);
  if (!positionals.length) throw new Error('Supply at least one frozen development panel.');
  const open = async (directory) => ({
    directory,
    manifest: await readMarketManifest(directory),
    labelDatabase: values['label-database'],
  });
  const panels = (await Promise.all(positionals.map(open))).sort(
    (left, right) => left.manifest.configuration.startAt - right.manifest.configuration.startAt,
  );
  const holdoutPanel = values.holdout ? await open(values.holdout) : null;
  const provenance = panels[0].manifest.configuration.provenance;
  for (const [index, panel] of [...panels, ...(holdoutPanel ? [holdoutPanel] : [])].entries()) {
    const config = panel.manifest.configuration;
    assert.equal(config.provenance, provenance, 'Cannot pool original and synthetic panels');
    if (index > 0)
      assert.ok(
        config.startAt > panels[index - 1].manifest.configuration.endAt,
        'Development and holdout grids must be separate and chronological',
      );
  }
  if (holdoutPanel) {
    const { embargoMs } = directionalSplitPolicy;
    assert.ok(
      holdoutPanel.manifest.configuration.startAt >
        panels.at(-1).manifest.configuration.endAt +
          Math.max(...policy.horizons) * 1000 +
          policy.labelWaitMs +
          embargoMs,
      'External holdout begins before the longest label cutoff and embargo have elapsed',
    );
  }
  const archive = values.output ? await createDirectionalArchive(values.output) : null;
  let report;
  try {
    report = await evaluatePanels(panels, holdoutPanel, archive);
    await archive?.finish(report);
  } catch (error) {
    await archive?.abort();
    throw error;
  }
  if (values.json) return console.log(JSON.stringify(report));
  console.table(
    report.cohorts.map(
      ({ horizonSeconds, scheduled, labeled, artifact, eventArtifact, training, holdout }) => ({
        horizonSeconds,
        scheduled,
        labeled,
        fittedVariants: Object.values(training.variants).filter((variant) => !variant.reason)
          .length,
        combinedFitted: Boolean(artifact),
        eventHeadsFitted: Boolean(eventArtifact),
        combinedHoldoutPairs: holdout?.paired.rows ?? null,
      }),
    ),
  );
  console.log(
    values.output
      ? 'Saved ' + path.join(values.output, 'report.json')
      : 'Use --json for full evaluation results.',
  );
};

try {
  await run();
} catch (error) {
  console.error('Directional learning failed.', error.message);
  process.exitCode = 1;
}
