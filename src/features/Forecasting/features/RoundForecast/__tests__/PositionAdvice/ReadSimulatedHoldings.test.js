/** @jest-environment node */
import { createClient } from '@libsql/client/node';
import { createTradingAdvisorRepository } from '@/services/research/tradingAdvisor/tradingAdvisor.repository';
import { createTradingAdvisorService } from '@/services/research/tradingAdvisor/tradingAdvisor.service';
import { createPaperTradingRepository } from '@/services/research/paperTrading/paperTrading.repository';
import { createPaperTradingService } from '@/services/research/paperTrading/paperTrading.service';
import { readRoundPositionEvidence } from '@/services/research/roundMonitoring/roundPositionEvidence.service';
import {
  createTradingInputs,
  createTradingForecast,
} from '@/features/SimulatedTrading/features/TradingAdvisor/__tests__/helpers/marketRulesFixtures';

jest.mock('server-only', () => ({}));
jest.mock('@libsql/client', () => jest.requireActual('@libsql/client/node'));

it('reconstructs both original simulated accounts from causal fills, reservations, exits and settlement', async () => {
  const client = createClient({ url: ':memory:' });
  const { contract: market, book } = createTradingInputs();
  let time = market.startsAt + 540_000;
  let probability = 0.9;
  const now = () => time;
  const loadBook = () => ({
    ...book,
    receivedAt: time,
    fee: { ...book.fee, checkedAt: time, validUntil: time + 30_000 },
  });
  const loadMarket = () => ({
    ...market,
    status: 'settled',
    result: 'yes',
    receivedAt: time,
    settledAt: time,
    settlementPrice: market.target + 100,
  });
  const paper = createPaperTradingService({
    repository: createPaperTradingRepository({ client, now }),
    now,
    loadBook,
    loadMarket,
  });
  const advisor = createTradingAdvisorService({
    repository: createTradingAdvisorRepository({ client, now }),
    now,
    loadBook,
    loadMarket,
  });
  const input = {
    market,
    getForecast: ({ contract, now }) => createTradingForecast(contract, now, probability),
  };
  const read = (observedAt = time) => readRoundPositionEvidence(client, { market, observedAt });
  try {
    expect(await read()).toMatchObject({ status: 'available', positions: [] });
    expect(
      (await client.execute("SELECT name FROM sqlite_master WHERE type='table'")).rows,
    ).toHaveLength(0);
    const intentionAt = time;
    await paper.advance(input);
    await advisor.advance(input);
    expect((await read()).positions).toEqual([
      expect.objectContaining({
        account: 'advisor',
        holdingStatus: 'pending',
        quantity: 0,
        fillId: null,
      }),
      expect.objectContaining({
        account: 'paper',
        holdingStatus: 'pending',
        quantity: 0,
        fillId: null,
      }),
    ]);
    time += 3000;
    await paper.advance(input);
    await advisor.advance(input);
    const heldAt = time;
    const held = await read();
    expect(held.positions).toHaveLength(2);
    for (const row of held.positions) {
      expect(row).toMatchObject({ side: 'UP', holdingStatus: 'held', fillAt: time });
      expect(row.quantity).toBeGreaterThan(0);
      expect(row.availableQuantity).toBe(row.quantity);
    }
    time += 30_000;
    probability = 0.05;
    await advisor.advance(input);
    const reserved = (await read()).positions[0];
    expect(reserved).toMatchObject({
      holdingStatus: 'held',
      quantity: held.positions[0].quantity,
      availableQuantity: 0,
      exitFillId: null,
    });
    time += 3000;
    await advisor.advance(input);
    const closed = (await read()).positions;
    expect(closed[0]).toMatchObject({
      holdingStatus: 'exited',
      quantity: 0,
      exitFillAt: time,
      fillId: held.positions[0].fillId,
    });
    expect(closed[1]).toMatchObject({ holdingStatus: 'held', fillId: held.positions[1].fillId });
    // A retrospective cutoff must continue to observe the original ownership and reservation.
    expect(await read(heldAt)).toEqual(held);
    expect((await read(intentionAt)).positions.map((row) => row.holdingStatus)).toEqual([
      'pending',
      'pending',
    ]);
    time = market.expiresAt + 65_000;
    await paper.advance({ ...input, market: await loadMarket() });
    expect((await read()).positions[1]).toMatchObject({
      holdingStatus: 'settled',
      quantity: 0,
      settledAt: time,
      officialOutcome: { result: 'yes' },
    });
  } finally {
    client.close();
  }
  // A failed connection cannot be mistaken for an observed empty portfolio.
  expect(await read()).toMatchObject({ status: 'unavailable', positions: [] });
});

it('keeps an observed no-fill distinct from a purchase after the account releases its capital', async () => {
  const client = createClient({ url: ':memory:' });
  const { contract: market, book } = createTradingInputs();
  let time = market.startsAt + 540_000;
  let available = true;
  const now = () => time;
  const loadBook = () =>
    available
      ? {
          ...book,
          receivedAt: time,
          fee: { ...book.fee, checkedAt: time, validUntil: time + 30_000 },
        }
      : null;
  const paper = createPaperTradingService({
    repository: createPaperTradingRepository({ client, now }),
    now,
    loadBook,
    loadMarket: () => null,
  });
  const input = {
    market,
    getForecast: ({ contract, now }) => createTradingForecast(contract, now, 0.95),
  };
  try {
    await paper.advance(input);
    available = false;
    time += 3000;
    await paper.advance(input);
    expect(await readRoundPositionEvidence(client, { market, observedAt: time })).toMatchObject({
      status: 'available',
      positions: [
        {
          holdingStatus: 'unfilled',
          side: 'UP',
          quantity: 0,
          noFillId: expect.any(String),
          noFillAt: time,
          fillId: null,
        },
      ],
    });
  } finally {
    client.close();
  }
});
