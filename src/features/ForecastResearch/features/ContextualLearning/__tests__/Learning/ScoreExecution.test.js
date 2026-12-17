/** @jest-environment node */

import {
  createSpecifiedMarket,
  createMarketMetadata,
  marketStart,
} from '@/features/MarketData/features/MarketFeeds/__tests__/helpers/marketRulesFixtures';
import { readExecutableQuote } from '../../../RecoveryResearch/utils/executionSimulation.utils';
import { contextExecution } from '../../utils/contextExecution.utils';

const ticker = createMarketMetadata().ticker;
const quote = (offset = 0) => {
  const now = marketStart + offset;
  const market = createSpecifiedMarket({
    now,
    raw: createMarketMetadata({
      yes_bid_dollars: 0.49,
      yes_ask_dollars: 0.5,
      no_bid_dollars: 0.5,
      no_ask_dollars: 0.51,
      yes_ask_size_fp: '2',
      yes_bid_size_fp: '2',
    }),
  });
  return readExecutableQuote(market, now, now);
};
const minutes = () =>
  Array.from({ length: 15 }, (_, i) => ({
    startAt: marketStart + i * 60_000,
    highMicros: null,
    lowMicros: null,
  }));
const simulate = (overrides = {}) =>
  contextExecution({
    startsAt: marketStart,
    issuedAt: marketStart - 30_000,
    ticker,
    direction: 'UP',
    quotes: [quote()],
    minutes: minutes(),
    ...overrides,
  });

describe('Settle paper entries and count post-issue threshold prints independently', () => {
  it('uses one full contract with recorded depth, exact fee rounding and no inferred 85¢ print', () => {
    const simulation = simulate();
    expect(simulation.UP).toEqual({ entryPrice: 0.5, net: 0.4825, hit85: false });
    expect(simulation.DOWN).toEqual({ entryPrice: 0.51, net: -0.5275, hit85: false });
    expect(simulate({ direction: null }).UP).toMatchObject({ entryPrice: 0.5, net: null });
    expect(simulate({ quotes: [{ ...quote(), yesBidSize: 0.99 }] }).DOWN.net).toBeNull();
    expect(simulate({ quotes: [{ ...quote(), yesBidSize: 0.99 }] }).UP.net).toBe(0.4825);
  });

  it('never picks an earlier, cheaper or later usable fill when the first post-delay quote fails', () => {
    const issuedAt = marketStart + 5000;
    const initial = quote(5250);
    const trade = (quotes) => simulate({ quotes, issuedAt }).UP;
    expect(trade([quote(5249)]).net).toBeNull();
    expect(trade([quote(5249), initial]).net).toBe(0.4825);
    expect(trade([quote(20250)]).net).toBe(0.4825);
    expect(trade([quote(20251)]).net).toBeNull();
    expect(trade([{ ...initial, observedAt: issuedAt + 6000 }]).net).toBeNull();
    for (const invalid of [{ usable: false }, { ticker: 'different' }, { yesAskSize: 0.8 }])
      expect(trade([quote(6000), { ...initial, ...invalid }]).entryPrice).toBeNull();
    expect(simulate({ issuedAt: marketStart + 899750, quotes: [quote(900000)] }).UP.net).toBeNull();
  });

  it('marks a partial first minute ambiguous unless a later complete minute proves the hit', () => {
    const tape = minutes();
    tape[0] = { ...tape[0], highMicros: 850000, lowMicros: 150000 };
    const at = (offset) => simulate({ minutes: tape, issuedAt: marketStart + offset });
    expect(at(0).UP.hit85).toBe(true);
    expect(at(0).DOWN.hit85).toBe(true);
    expect(at(1).UP.hit85).toBeNull();
    expect(at(1).DOWN.hit85).toBeNull();
    expect(at(60_000).UP.hit85).toBe(false);
    tape[4] = { ...tape[4], highMicros: 850000, lowMicros: 150001 };
    expect(at(1).UP.hit85).toBe(true);
    expect(at(60_000).DOWN.hit85).toBe(false);
    tape[2] = null;
    expect(at(60_000).UP.hit85).toBe(true);
    expect(at(60_000).DOWN.hit85).toBeNull();
  });

  it('distinguishes no trades from gaps, malformed ranges and pre-issuance activity', () => {
    const tape = minutes();
    tape[0] = { ...tape[0], highMicros: 849999, lowMicros: 150001 };
    expect(simulate({ minutes: tape }).UP.hit85).toBe(false);
    expect(simulate({ minutes: tape }).DOWN.hit85).toBe(false);
    expect(simulate({ minutes: tape.slice(1) }).UP.hit85).toBeNull();
    expect(simulate({ minutes: tape.slice(1), issuedAt: marketStart + 60_000 }).UP.hit85).toBe(
      false,
    );
    expect(simulate({ minutes: [...tape, tape[0]] }).UP.hit85).toBeNull();
    tape[0].lowMicros = null;
    expect(simulate({ minutes: tape }).DOWN.hit85).toBeNull();
    expect(simulate({ issuedAt: marketStart + 900000 }).DOWN.hit85).toBeNull();
  });
});
