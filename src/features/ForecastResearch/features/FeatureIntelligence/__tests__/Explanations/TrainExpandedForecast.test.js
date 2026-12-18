/** @jest-environment node */
import { createClient } from '@libsql/client';
import { digest } from '@/services/research/probabilistic/receipts.repository';
import { addExpandedFits } from '@/services/research/featureIntelligence/expandedTraining.service';
import {
  projectionReader,
  saveFeatureIntelligence,
} from '@/services/research/featureIntelligence/featureIntelligence.repository';
import {
  contextRow,
  publication,
} from '../../../ContextualLearning/__tests__/Learning/helpers/contextRow';
import {
  predictContextModels,
  trainContextModels,
} from '../../../ContextualLearning/utils/contextModels.utils';
import { researchFeatureVersion } from '../../utils/contextMeasurements.utils';
import { contextFeaturesForFit } from '../../utils/featureRegistry.utils';

jest.mock('server-only', () => ({}));

it('learns a supplemental signal from verified receipt pages and withholds only the expanded fit after damage', async () => {
  const client = createClient({ url: ':memory:' });
  try {
    const projections = new Map();
    const rows = Array.from({ length: 768 }, (_, index) => {
      const row = contextRow(index);
      const { momentum_return1, structuralRisk } = row.features;
      const features = { momentum_return1, structuralRisk };
      // Only the frozen technical observation has the alternating pattern.
      const technical = { trend: { mature: Boolean(index % 2) } };
      const receiptHash = digest(
        JSON.stringify({ decisionAt: row.decisionAt, features, technical }),
      );
      projections.set(receiptHash, contextFeaturesForFit({ ...row, features, technical }));
      return { ...row, features, receiptHash };
    });
    const hashes = rows.map((row) => row.receiptHash);
    const empty = await projectionReader(client);
    expect((await empty(hashes)).size).toBe(0);
    await saveFeatureIntelligence(client, {
      summary: { asOf: publication },
      pages: new Map(),
      research: new Map(),
      calls: [],
      projections,
    });
    const read = await projectionReader(client);
    const loaded = await read(hashes.slice().reverse());
    expect(loaded.size).toBe(rows.length);
    for (const [index, hash] of hashes.entries())
      expect(loaded.get(hash).context_trendMature).toBe(index % 2);

    const study = trainContextModels(rows, publication);
    const models = study.artifact.checkpoints['T-60'].models;
    expect(models.G).toBeDefined();
    expect(models.expanded).toBeUndefined();
    const original = JSON.stringify(models.G);
    await addExpandedFits(client, study, rows, publication);
    const folds = study.report.checkpoints['T-60'].folds.map((fold) => fold.expanded);
    expect(folds[0]).toEqual({ reason: 'insufficient_split_support', required: 288 });
    expect(folds[1].selectedKeys).toEqual(['context_trendMature']);
    expect(folds[2]).toMatchObject({
      selectedKeys: ['context_trendMature'],
      added: [],
      removed: [],
    });
    expect(study.report.checkpoints['T-60'].expanded.test).toMatchObject({
      scored: 96,
      accuracy: 1,
    });
    expect(models.expanded.columns.map(({ key }) => key)).toContain('context_trendMature');
    expect(JSON.stringify(models.G)).toBe(original);
    const next = contextRow(901);
    const packet = { decisionAt: next.decisionAt, round: { startsAt: next.startsAt } };
    const forecast = (mature) =>
      predictContextModels(
        study.artifact,
        {
          ...next,
          technical: { trend: { mature } },
        },
        packet,
      );
    const positive = forecast(true);
    const negative = forecast(false);
    expect(positive.expanded.direction).toBe('UP');
    expect(negative.expanded.direction).toBe('DOWN');
    expect(positive.G).toBeDefined();
    expect(negative.G).toEqual(positive.G);

    // A damaged final test observation must invalidate the study, even
    // though the training and calibration pages remain readable.
    await client.execute({
      sql: "UPDATE feature_intelligence_pages SET checksum='bad' WHERE page=?",
      args: [researchFeatureVersion + ':' + hashes.at(-1)],
    });
    await expect(read(hashes)).rejects.toThrow(/Damaged/);
    const damaged = trainContextModels(rows, publication);
    await addExpandedFits(client, damaged, rows, publication);
    expect(damaged.report.checkpoints['T-60'].expanded).toEqual({
      reason: 'projection_or_fit_unavailable',
    });
    const remaining = damaged.artifact.checkpoints['T-60'].models;
    expect(remaining.expanded).toBeUndefined();
    expect(JSON.stringify(remaining.G)).toBe(original);
    expect(damaged.report.checkpoints['T-60'].folds[1].expanded.test.scored).toBe(96);
  } finally {
    client.close();
  }
});
