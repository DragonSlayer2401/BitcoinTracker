/** @jest-environment node */
import { auditTraining } from '@/services/research/probabilistic/audit.repository';
import { summarizeInputs } from '@/services/research/probabilistic/progress.repository';
import { createClient } from '@libsql/client';
import { createResearchRepository } from '@/services/research/research.repository';
import {
  advanceLearning,
  readModelReport,
} from '@/services/research/probabilistic/learning.repository';
import { readArchive } from '@/services/research/probabilistic/archive.repository';
import { digest } from '@/services/research/probabilistic/receipts.repository';
import { readOpeningPriceInputs } from '@/services/research/openingRound/openingRoundObserver.service';
import {
  writeProbabilisticOpening,
  replayOpening,
} from '@/services/research/probabilistic/opening.repository';
import {
  coinbaseFeeds,
  marketAt,
  marketStart,
} from '@/features/Forecasting/features/RoundForecast/__tests__/helpers/openingFixtures';
import {
  getOpeningRound,
  createOpeningReference,
} from '@/features/Forecasting/features/RoundForecast/utils/roundOpening.utils';
import { getKalshiOutcome } from '@/features/MarketData/utils/kalshi/contract.utils';

jest.mock('server-only', () => ({}));

const buildArchive = async (client, { count = 483, missingChart = null } = {}) => {
  const market = marketAt(marketStart, 50000);
  const sample = createOpeningReference(
    getOpeningRound(marketStart),
    market,
    marketStart,
    marketStart,
  );
  const tx = await client.transaction('write');
  try {
    for (let i = 0; i < count; i++) {
      const round = getOpeningRound(marketStart + i * 900000);
      const { startsAt, expiresAt, key } = round;
      const decisionAt = startsAt - 60000;
      const sign = i % 2 ? -1 : 1;
      const modelVersion = 'coinbase-opening-path-v1';
      const side = 'UP';
      const method = 'primary_path_trend';
      const technical = JSON.stringify({
        roundKey: key,
        decisionAt,
        provenance: 'original-recording',
        schemaVersion: 'round-opening-technical-v2',
        modelVersion,
        trend: { side, method },
        thesis: { contradicting: ['Weak pressure'] },
        inputAvailability: { candlesAt: decisionAt + Number(i === 0) },
        series: {
          construction: 'native-minutes',
          sourceId: 'coinbase-btc-usd',
          instrument: 'BTC-USD',
        },
        anchor: { eventAt: decisionAt, availableAt: decisionAt, price: 50000 },
        chart: {
          roundHorizon:
            i === missingChart
              ? null
              : {
                  intervalSeconds: 300,
                  horizonSeconds: 900,
                  confirmations: {
                    vwapBasis: 'five-bar-HLC3-volume-weighted',
                    candleVwap: 50000 - sign * 10,
                    ema9Change: sign * 5,
                    ema9Acceleration: sign,
                    obvChange: 3 * sign,
                  },
                },
        },
      });
      const ticker = 'KXBTC15M-TEST-' + i;
      const availableAt = expiresAt + 1000;
      const reference = {
        ...sample,
        ticker,
        receivedAt: startsAt,
        marketReceivedAt: startsAt,
        availableAt: startsAt,
        closingWindow: { ...sample.closingWindow, startAt: expiresAt - 60000, endAt: expiresAt },
      };
      const outcome = getKalshiOutcome(
        {
          ...market,
          startsAt,
          expiresAt,
          ticker,
          receivedAt: availableAt,
          settledAt: availableAt,
          status: 'finalized',
          settlementPrice: 50000 + sign,
          result: sign > 0 ? 'yes' : 'no',
        },
        availableAt,
      );
      await tx.execute({
        sql: 'INSERT INTO round_openings VALUES(?,?,?,?,?)',
        args: [key, decisionAt, decisionAt, i === 1 ? 'damaged' : digest(technical), technical],
      });
      await tx.execute({
        sql: 'INSERT INTO round_opening_decisions VALUES(?,?,?)',
        args: [
          key,
          decisionAt + Number(i === 5),
          JSON.stringify({
            schemaVersion: i === 6 ? 'round-opening-decision-v3' : 'round-opening-decision-v2',
            modelVersion: i === 7 ? 'other' : modelVersion,
            roundKey: key,
            technicalDecisionAt: decisionAt + Number(i === 4),
            issuedAt: decisionAt,
            side: i === 8 ? 'DOWN' : side,
            reason: method,
          }),
        ],
      });
      await tx.execute({
        sql: 'INSERT INTO round_opening_references VALUES(?,?,?,?)',
        args: [key, startsAt, startsAt, JSON.stringify(reference)],
      });
      await tx.execute({
        sql: "INSERT INTO round_learning_reviews(starts_at,expires_at,outcome,prediction,issue_status,outcome_status,payload) VALUES(?,?,?,?,'issued','verified',?)",
        args: [
          startsAt,
          expiresAt,
          sign > 0 ? 'UP' : 'DOWN',
          side,
          JSON.stringify({
            modelVersion,
            issuedAt: decisionAt,
            cutoffAt: decisionAt,
            prediction: side,
            originalCall: i === 9 ? 'DOWN' : side,
            officialReceipt: i === 2 ? null : outcome,
            officialAvailableAt: availableAt,
          }),
        ],
      });
    }
    // This isolated fixture starts after both journal projections were refreshed.
    await tx.execute('DELETE FROM forecast_journal_dirty');
    await tx.execute('DELETE FROM round_learning_dirty');
    await tx.commit();
  } finally {
    tx.close();
  }
};

it('accepts only matching issued V2 calls independently of chart reconstruction', async () => {
  const client = createClient({ url: ':memory:' });
  try {
    await createResearchRepository({ client, now: () => marketStart }).initialize();
    await buildArchive(client, { count: 11, missingChart: 10 });
    const at = marketStart + 11 * 900000 + 2000;
    const plain = await readArchive(client, at);
    const diagnostics = await readArchive(client, at, { includeDiagnostics: true });
    expect(plain.every((row) => !row.rule)).toBe(true);
    for (const [index, row] of plain.entries()) expect(diagnostics[index]).toMatchObject(row);
    expect(diagnostics.filter((row) => row.rule).map((row) => row.startsAt)).toEqual([
      plain[3].startsAt,
      plain[10].startsAt,
    ]);
    expect(diagnostics[3].rule).toMatchObject({
      v2Version: 'coinbase-opening-path-v1',
      v2Direction: 'UP',
      outcome: 'DOWN',
      close: 49999,
      target: 50000,
      sourceHash: plain[3].sourceHash,
      settlementHash: plain[3].settlementHash,
      contradictions: ['Weak pressure'],
    });
    expect(diagnostics[10]).toMatchObject({
      reason: 'missing_comparable_chart',
      category: 'partial',
      rule: { outcome: 'UP' },
    });
  } finally {
    client.close();
  }
});

it('isolates reconstructed observations, ignores future and damaged records and shadows a skipped opening', async () => {
  const client = createClient({ url: ':memory:' });
  try {
    const repository = createResearchRepository({ client, now: () => marketStart + 484 * 900000 });
    await repository.initialize();
    await buildArchive(client);
    const at = marketStart + 483 * 900000 + 2000;
    const archive = await readArchive(client, at);
    expect(archive.slice(0, 3).map((row) => row.reason)).toEqual([
      'invalid_input_clock',
      'damaged_or_conflicting_opening',
      'missing_verified_label',
    ]);
    expect(archive.filter((row) => row.category === 'reconstructed')).toHaveLength(480);
    const result = await advanceLearning(client, () => at);
    expect(result.eligible).toBe(0);
    expect((await readModelReport(client, at)).pretraining).toMatchObject({
      validated: false,
      eligible: 480,
      validation: { scored: 96 },
    });
    const round = getOpeningRound(at + 900000);
    const decisionAt = round.startsAt - 60000;
    const marketData = coinbaseFeeds(decisionAt, 50000, 1);
    const evidence = { marketData, ...readOpeningPriceInputs(decisionAt, { marketData }) };
    const input = {
      round,
      decisionAt,
      issuedAt: decisionAt,
      evidence,
      reason: 'no_supporting_chart_pattern',
    };
    const shadow = await writeProbabilisticOpening(client, input);
    expect(shadow.production).toBeNull();
    expect(shadow.payload).toMatchObject({
      direction: 'UP',
      role: 'shadow',
      v2Direction: null,
      training: { origin: 'reconstructed' },
    });
    expect(await replayOpening(client, round.startsAt)).toMatchObject({ status: 'exact' });
    expect(await repository.readOpeningRound(round, decisionAt)).toMatchObject({
      probabilistic: { direction: 'UP' },
    });
    expect(await writeProbabilisticOpening(client, input)).toBeNull();
    const report = await readModelReport(client, round.startsAt);
    expect(report.pretraining.prospective.v3Issued).toBe(1);
    expect(report.candidate.v3Issued).toBe(0);
    expect(report.history).toHaveLength(0);
    expect(await repository.readTrainingProgress()).toMatchObject({
      eligible: 0,
      pretraining: { status: 'experimental' },
    });
    const audit = await auditTraining(client, round.startsAt);
    expect(audit).toMatchObject({
      snapshots: 1,
      eligible: 0,
      completed: 0,
      exclusions: { round_in_progress: 1 },
      observations: [{ replay: 'exact', observedBrti: 0 }],
    });
    // Damage an isolated packet without altering the frozen forecast.
    await client.execute(
      "UPDATE probabilistic_sources SET compressed=X'00' WHERE digest=(SELECT source_hash FROM probabilistic_openings LIMIT 1)",
    );
    expect(await auditTraining(client, round.startsAt)).toMatchObject({
      exclusions: { damaged_source: 1 },
      observations: [{ replay: 'failed_verification' }],
    });
    await advanceLearning(client, () => round.startsAt);
    expect(await repository.readTrainingProgress()).toMatchObject({
      exclusions: { damaged_source: 1 },
    });
  } finally {
    client.close();
  }
}, 30000);

it('uses actual elapsed time, counts gaps and preserves older checkpoint totals', () => {
  const day = 86400000;
  const asOf = marketStart + day * 10;
  const good = (start) => ({
    startsAt: start,
    expiresAt: start + 900000,
    settledAt: start + 905000,
    valid: true,
    outcome: 'UP',
    snapshot: true,
  });
  const older = [
    good(marketStart),
    { startsAt: marketStart + 900000, reason: 'no_original_receipt' },
  ];
  const recent = [good(asOf - day), good(asOf - day / 2)];
  const summary = summarizeInputs(recent, asOf, summarizeInputs(older, asOf));
  expect(summary).toEqual(summarizeInputs([...older, ...recent], asOf));
  expect(summary).toMatchObject({
    eligible: 3,
    gaps: 1,
    ratePerDay: 2 / 7,
    estimatedReadyAt: asOf + (477 * 7 * day) / 2,
  });
  expect(summarizeInputs(recent.slice(1), asOf).estimatedReadyAt).toBeNull();
});
