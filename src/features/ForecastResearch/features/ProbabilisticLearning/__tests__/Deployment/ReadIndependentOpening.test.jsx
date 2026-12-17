import { createClient } from '@libsql/client';
import { render, screen, within } from '@testing-library/react';
import OpeningPrediction from '@/features/Forecasting/features/RoundForecast/components/OpeningPrediction';
import {
  marketStart,
  patternFeeds,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import { getOpeningRound } from '@/features/Forecasting/features/RoundForecast/utils/roundSchedule.utils';
import {
  createOpeningRoundObserver,
  readOpeningPriceInputs,
} from '@/services/research/openingRound/openingRoundObserver.service';
import { createResearchRepository } from '@/services/research/research.repository';
import { forecastPacket, readArtifact } from '@/services/research/probabilistic/forecast.service';
import { replayOpening } from '@/services/research/probabilistic/opening.repository';
import {
  digest,
  readSource,
  storeSource,
} from '@/services/research/probabilistic/receipts.repository';
import { fitArchive, requiredExamples } from '../../utils/pretraining.utils';

jest.mock('server-only', () => ({}));

const round = getOpeningRound(marketStart);
const cutoff = marketStart - 60_000;
let client;

// The synthetic labels have a negative association with VWAP distance.
// The fit never sees an incumbent prediction.
beforeEach(async () => {
  client = createClient({ url: ':memory:' });
  await createResearchRepository({ client }).initialize();
  const archive = Array.from({ length: requiredExamples }, (_, index) => {
    const startsAt = marketStart - (requiredExamples + 2 - index) * 900_000;
    const distance = index % 2 ? 0.0003 : -0.0003;
    return {
      startsAt,
      expiresAt: startsAt + 900_000,
      decisionAt: startsAt - 60_000,
      settledAt: startsAt + 905_000,
      category: 'reconstructed',
      features: { chart_vwapDistance: distance },
      outcome: distance < 0 ? 'UP' : 'DOWN',
    };
  });
  const publishedAt = cutoff - 1000;
  const { artifact, examples } = fitArchive(archive, publishedAt);
  const cohortHash = await storeSource(client, examples);
  const model = JSON.stringify({ ...artifact, cohortHash });
  await client.execute({
    sql: `INSERT INTO probabilistic_pretraining
      (published_at,effective_open,examples,artifact_id,artifact,report,cohort_hash)
      VALUES(?,?,?,?,?,'{}',?)`,
    args: [publishedAt, marketStart, examples.length, digest(model), model, cohortHash],
  });
});
afterEach(() => client.close());

const saveOpening = async (step) => {
  const repository = createResearchRepository({ client, now: () => cutoff });
  const evidence = { marketData: patternFeeds(cutoff, 50_060, step) };
  await createOpeningRoundObserver(repository).predictNext(
    cutoff,
    () => readOpeningPriceInputs(cutoff, evidence),
    evidence,
  );
  const { rows } = await client.execute('SELECT * FROM probabilistic_openings');
  expect(rows).toHaveLength(1);
  return rows[0];
};

it.each([
  [1, 'UP', 'DOWN'],
  [-1, 'DOWN', 'UP'],
])(
  'displays independently saved calls for a %i price step, V2 %s and V3 %s',
  async (step, v2, v3) => {
    const saved = await saveOpening(step);
    const { probabilityUp, direction } = JSON.parse(saved.payload);
    expect(direction).toBe(v3);
    expect(await replayOpening(client, marketStart)).toMatchObject({ status: 'exact', direction });
    const reader = createResearchRepository({ client, now: () => marketStart });
    const record = await reader.readOpeningRound(round);
    expect(record).toMatchObject({
      decision: { side: v2 },
      probabilistic: { direction, v2Direction: v2, probabilityUp, artifactId: saved.artifact_id },
    });
    const view = (record) => (
      <OpeningPrediction opening={{ record, startsAt: marketStart }} now={marketStart} compact />
    );
    const { rerender } = render(view(record));
    expect(within(screen.getByText('V2 official').parentElement).getByText(v2)).toBeVisible();
    expect(within(screen.getByText('V3 experimental').parentElement).getByText(v3)).toBeVisible();
    expect(screen.getByText('Models disagree')).toBeVisible();
    const tenths = Math.round(probabilityUp * 1000);
    expect(
      screen.getByText(`V3 settlement · UP ${tenths / 10}% · DOWN ${(1000 - tenths) / 10}%`),
    ).toBeVisible();

    await client.execute("UPDATE probabilistic_openings SET content_hash='damaged'");
    rerender(view(await reader.readOpeningRound(round)));
    expect(screen.getByText(v2)).toBeVisible();
    expect(screen.queryByText('V3 experimental')).toBeNull();
    expect(screen.queryByText('Models agree')).toBeNull();
  },
);

it('scores measurements independently of the selected V2 direction, pattern and projections', async () => {
  const saved = await saveOpening(1);
  const packet = await readSource(client, saved.source_hash);
  const fit = await readArtifact(client, saved.artifact_id, cutoff);
  const original = forecastPacket(packet, fit);
  expect(original).toMatchObject({ v2Direction: 'UP', direction: 'DOWN' });
  const { issue } = packet.sample;
  const chart = issue.forecasts.find((row) => row.horizonSeconds === 900);
  packet.technical.trend = { side: 'DOWN' };
  packet.technical.thesis = null;
  packet.technical.pricePaths = { decisionAt: cutoff, paths: [], primaryPathId: null };
  Object.assign(chart, {
    expectedPrice: issue.anchor.price - 100,
    outlook: 'bearish',
    primaryPattern: { type: 'falling-channel', bias: 'bearish', state: 'confirmed' },
    hypothesis: 'trend-continuation',
  });
  const changed = forecastPacket(packet, fit);
  expect(changed).toMatchObject({
    v2Direction: 'DOWN',
    direction: 'DOWN',
    features: { pattern_direction: -1, path_primary: null },
    probabilityUp: original.probabilityUp,
  });
  expect(changed.features.path_chart).not.toEqual(original.features.path_chart);

  chart.confirmations.candleVwap = issue.anchor.price + 10;
  expect(forecastPacket(packet, fit)).toMatchObject({ v2Direction: 'DOWN', direction: 'UP' });
  chart.confirmations.candleVwap = null;
  expect(forecastPacket(packet, fit)).toMatchObject({
    v2Direction: 'DOWN',
    direction: null,
    reason: 'incompatible_archive_chart',
  });
});
