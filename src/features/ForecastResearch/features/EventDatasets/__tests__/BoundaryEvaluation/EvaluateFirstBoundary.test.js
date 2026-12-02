import { createDistinctBoundaryEvaluation } from '../../utils/distinctBoundaryEvaluation.utils';

it('claims a level before its label, censors the first call, and scores other levels on the same price observations', () => {
  const study = createDistinctBoundaryEvaluation(),
    first = { id: 'first' },
    later = { id: 'later' };
  const support = {
    id: 'support',
    role: 'support',
    kind: 'zone',
    strength: 'established',
    intervalSeconds: 60,
  };
  const resistance = { ...support, id: 'resistance', role: 'resistance' };
  const events = {
    firstTouch: { fromMs: 5000, toMs: 10000 },
    touch: true,
    eligibleCloses: 1,
    rejectionMs: 60000,
    closingBreak: false,
    reclaimMs: null,
  };
  const primary = {
    firstTouchMs: 13000,
    rejectionMs: 60000,
    closingBreakMs: null,
    reclaimMs: null,
  };
  const flat = { firstTouchMs: null, rejectionMs: null, closingBreakMs: null, reclaimMs: null };
  study.register(first, support);
  study.register(later, support);
  study.register(later, resistance);
  study.resolve(
    first,
    support,
    { status: 'censored', reason: 'incomplete_price_history' },
    null,
    null,
  );
  study.resolve(later, support, { status: 'scored', events }, primary, flat);
  study.resolve(later, resistance, { status: 'scored', events }, primary, flat);
  const report = study.finish();
  expect(report).toMatchObject({
    distinctBoundaries: 2,
    repeatedCalls: 1,
    censored: 1,
    pending: 0,
    overall: {
      resolved: 1,
      resistanceRejection: { paired: 1, primaryHits: 1, flatCorrect: 0 },
      supportBounce: { paired: 0 },
    },
    firstTouchTiming: {
      primary: { pairedTouches: 1, minimumPossibleMaeMs: 3000 },
      flat: { pairedTouches: 0, minimumPossibleMaeMs: null },
      sharedHits: {
        primary: { pairedTouches: 0, minimumPossibleMaeMs: null },
        flat: { pairedTouches: 0, minimumPossibleMaeMs: null },
      },
    },
  });
  expect(report.byTimeframe[60]).toEqual(report.byStrength.established);
});
