import 'server-only';
import {
  checkpointRows,
  trainingExamples,
} from '@/features/ForecastResearch/features/ContextualLearning/utils/contextRows.utils';
import { walkForward } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/walkForward.utils';
import { TRAINING_POLICY } from '@/features/ForecastResearch/features/ProbabilisticLearning/utils/training.config';
import { fitExpandedModel } from '@/features/ForecastResearch/features/FeatureIntelligence/utils/expandedModel.utils';
import {
  contextFeaturesForFit,
  contextResearchKeys,
} from '@/features/ForecastResearch/features/FeatureIntelligence/utils/featureRegistry.utils';
import { decodeContextSnapshot } from '../contextual/contextual.repository';
import { readSource } from '../probabilistic/receipts.repository';
import { projectionReader } from './featureIntelligence.repository';

// Cache only the unscaled, frozen measurements across overlapping folds.
// Support, normalization, splits and calibration are refitted in each one.
const loadProjections = async (client, cached, fold, loaded) => {
  const examples = [...fold.training, ...fold.calibration, ...fold.selection, ...fold.test];
  const missing = examples.filter(({ source }) => !loaded.has(source.receiptHash));
  const projections = await cached(missing.map(({ source }) => source.receiptHash));
  for (const { source } of missing) {
    const { receiptHash, startsAt, checkpoint } = source;
    let features = projections.get(receiptHash);
    if (!features) {
      const {
        rows: [record],
      } = await client.execute({
        sql: `SELECT * FROM contextual_snapshots
          WHERE starts_at=? AND checkpoint=? AND content_hash=?`,
        args: [startsAt, checkpoint, receiptHash],
      });
      const original = decodeContextSnapshot(record);
      if (!original) throw new Error('Missing training input.');
      const packet = await readSource(client, record.source_hash);
      features = contextFeaturesForFit(original, packet);
    }
    if (
      !contextResearchKeys.every((key) => features[key] === null || Number.isFinite(features[key]))
    )
      throw new Error('Incomplete projection.');
    loaded.set(receiptHash, features);
  }
  for (const row of examples) row.features = loaded.get(row.source.receiptHash);
};

// Earlier test blocks describe selection stability. Only the final scheduled
// fold can supply a shadow artifact, even if an earlier one scored better.
export const addExpandedFits = async (client, study, rows, asOf) => {
  if (!study.artifact) return;
  const cached = await projectionReader(client);
  const grouped = checkpointRows(rows);
  for (const [checkpoint, fit] of Object.entries(study.artifact.checkpoints)) {
    const report = study.report.checkpoints[checkpoint];
    const { examples } = trainingExamples(grouped[checkpoint], asOf);
    const end = examples.length - (examples.length % TRAINING_POLICY.blockRows);
    const window = examples.slice(Math.max(0, end - study.report.maximumRows), end);
    const folds = walkForward(window);
    const last = folds.at(-1);
    if (
      !last?.usable ||
      last.periods.training.first !== fit.trainingStart ||
      last.periods.training.last !== fit.trainingEnd ||
      last.periods.test.availableAt !== fit.validationEnd
    )
      continue;
    const loaded = new Map();
    let previous;
    for (const [index, fold] of folds.entries()) {
      if (!fold.usable) continue;
      const review = report.folds[index];
      try {
        await loadProjections(client, cached, fold, loaded);
        const { model, metrics, ...status } = fitExpandedModel(fold);
        review.expanded = metrics ?? status;
        if (model) {
          const keys = [...new Set(model.columns.map(({ key }) => key))];
          review.expanded.selectedKeys = keys;
          if (previous) {
            review.expanded.added = keys.filter((key) => !previous.includes(key));
            review.expanded.removed = previous.filter((key) => !keys.includes(key));
          }
          previous = keys;
          if (fold === last) {
            fit.models.expanded = model;
            report.models.push('expanded');
          }
        }
      } catch {
        review.expanded = { reason: 'projection_or_fit_unavailable' };
      }
      if (fold === last) report.expanded = review.expanded;
    }
  }
};
