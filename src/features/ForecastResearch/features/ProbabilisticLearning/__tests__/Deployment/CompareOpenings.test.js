/** @jest-environment node */
import {
  assessDeployment,
  isOperationalFault,
  prospectiveMetrics,
  evidencePlan,
  measureDrift,
} from '../../utils/prospective.utils';

const plan = evidencePlan();
const start = Date.UTC(2027, 0, 1);
const duration = 900_000;
const day = 96 * duration;
const fullHorizon = Math.ceil(plan.required / 8) * 8;
const strongCount = 30 * 96;
const opposite = (side) => (side === 'UP' ? 'DOWN' : 'UP');
const probabilityUp = (direction) => (direction === 'UP' ? 0.8 : 0.2);
const cohort = Array.from({ length: fullHorizon }, (_, i) => {
  const outcome = i % 2 ? 'UP' : 'DOWN';
  const direction = i % 5 === 0 ? opposite(outcome) : outcome;
  return {
    startsAt: start + i * duration,
    valid: true,
    artifactId: 'frozen-id',
    role: 'shadow',
    outcome,
    direction,
    v2Version: 'coinbase-opening-path-v2',
    v2Direction: i % 3 === 0 ? opposite(outcome) : outcome,
    probabilityUp: probabilityUp(direction),
  };
});
const strong = cohort.slice(0, strongCount);

it('uses the old power calculation as a retirement horizon and allows a strong lift sooner', () => {
  expect(plan).toMatchObject({
    required: 17442,
    alpha: 0.025,
    minimumDays: 30,
    meaningfulGain: 0.03,
  });
  expect(evidencePlan(2).alpha).toBeLessThan(plan.alpha);
  expect(() => evidencePlan(0)).toThrow();
  const skipped = {
    startsAt: start - duration,
    v2Version: strong[0].v2Version,
    v2Direction: 'UP',
    outcome: 'UP',
    direction: null,
  };
  const assessment = assessDeployment([skipped, ...strong]);
  expect(assessment).toMatchObject({
    action: 'promoted',
    statisticallySupported: true,
    promotionEligible: true,
    accumulated: strongCount,
  });
  expect(assessment.comparison.anytimeP).toBeLessThan(plan.alpha);
  expect(assessment.accumulated).toBeLessThan(plan.required);
  const metrics = prospectiveMetrics([skipped, ...strong.slice(0, 200)]);
  expect(metrics.v2Only).toBe(1);
  expect(metrics.paired).toBe(200);
  expect(metrics.corrected).toBeGreaterThan(metrics.spoiled);
  expect(metrics.accuracyGain.interval).toHaveLength(2);
  expect(measureDrift(cohort).n).toBe(384);
});

it('only consumes closed UTC blocks after settlement grace and never promotes on one hot streak', () => {
  expect(assessDeployment(strong.slice(0, 29 * 96)).action).toBe('collecting');
  expect(assessDeployment(strong.slice(0, 7)).accumulated).toBe(0);
  expect(assessDeployment(strong.slice(0, 15)).accumulated).toBe(8);
  const through = start + 31 * day;
  const earlier = assessDeployment(cohort, 1, false, through - 1);
  expect(earlier.accumulated).toBe(strongCount - 8);
  const complete = assessDeployment(cohort, 1, false, through);
  expect(complete).toEqual(assessDeployment([...strong].reverse()));
  expect(assessDeployment([...strong, strong[0]]).promotionEligible).toBe(false);
});

it('keeps weak or noisy paired gains in review and rejects an unsupported fit at the horizon', () => {
  const same = cohort.map((row) => ({ ...row, v2Direction: row.direction }));
  const weak = strong.map((row, i) => ({
    ...row,
    v2Direction: i % 60 === 1 ? opposite(row.outcome) : row.direction,
  }));
  expect(assessDeployment(weak)).toMatchObject({ action: 'collecting', promotionEligible: false });
  expect(assessDeployment(same.slice(0, -1)).action).toBe('collecting');
  expect(assessDeployment(same)).toMatchObject({
    action: 'rejected',
    comparison: { logEvidence: 0, anytimeP: 1 },
  });
  const unresolved = strong.map((row) => ({ ...row, outcome: null }));
  expect(assessDeployment(unresolved).comparison.gain).toBeLessThan(0);
  expect(assessDeployment(unresolved).statisticallySupported).toBe(false);
});

it('requires longer observation for a noisy three-point edge than for strong gains', () => {
  const moderate = cohort.slice(0, 90 * 96).map((row, i) => {
    // Of every thirty eight-slot blocks, seventeen have two corrections and
    // thirteen have two spoiled calls. Net improvement is 3.33 points.
    const favorable = (Math.floor(i / 8) * 11) % 30 < 17;
    const error = i % 8 >= 6;
    const direction = error ? opposite(row.outcome) : row.outcome;
    const changed = favorable ? i % 8 < 2 : error;
    return {
      ...row,
      direction,
      probabilityUp: probabilityUp(direction),
      v2Direction: changed ? opposite(direction) : direction,
    };
  });
  const early = assessDeployment(moderate.slice(0, strongCount));
  expect(early.comparison.gain).toBeGreaterThan(plan.meaningfulGain);
  expect(early.comparison.anytimeP).toBeGreaterThan(plan.alpha);
  expect(early.action).toBe('collecting');
  expect(assessDeployment(moderate).action).toBe('promoted');
});

it('scores differences within a block jointly and never treats skips as extra wins', () => {
  const aligned = strong.slice(0, 8).map((row) => ({
    ...row,
    v2Direction: opposite(row.outcome),
    direction: row.outcome,
    probabilityUp: probabilityUp(row.outcome),
  }));
  const { comparison } = assessDeployment(aligned);
  // E = average(1+f) for one winning 8-call block. Eight independent tests
  // would incorrectly multiply eight full-size factors instead.
  expect(Math.exp(comparison.logEvidence)).toBeCloseTo(1 + (0.125 + 0.25 + 0.5 + 0.75 + 0.95) / 5);
  const sparse = aligned.map((row, i) => (i ? { ...row, direction: null } : row));
  expect(Math.exp(assessDeployment(sparse).comparison.logEvidence)).toBeCloseTo(
    1 + (0.125 + 0.25 + 0.5 + 0.75 + 0.95) / 40,
  );
  const missed = strong.map((row, i) => (i % 4 === 0 ? { ...row, direction: null } : row));
  expect(assessDeployment(missed).promotionEligible).toBe(false);
});

it('separates statistically supported paired improvement from production eligibility', () => {
  const novel = { ...strong[1], startsAt: start - duration, v2Direction: null };
  const assessment = assessDeployment([novel, ...strong]);
  expect(assessment).toMatchObject({
    action: 'collecting',
    statisticallySupported: true,
    promotionEligible: false,
    novel: { scored: 1 },
  });
  const mixed = strong.map((row, i) => (i % 4 < 2 ? { ...row, v2Direction: null } : row));
  expect(assessDeployment(mixed).action).toBe('promoted');
  const bad = strong.map((row, i) =>
    i < strong.length / 4 ? { ...row, v2Direction: row.outcome } : row,
  );
  expect(assessDeployment(bad).promotionEligible).toBe(false);
  const constant = strong.map((row) => ({
    ...row,
    direction: 'UP',
    probabilityUp: 0.65,
    outcome: row.startsAt % (4 * duration) ? 'UP' : 'DOWN',
    v2Direction: 'DOWN',
  }));
  expect(assessDeployment(constant).promotionEligible).toBe(false);
});

it('blocks a gain over V2 when the challenger loses to the majority direction alone', () => {
  const rows = strong.map((row, i) => ({
    ...row,
    outcome: i % 12 < 2 ? 'DOWN' : 'UP',
    v2Direction: 'DOWN',
    direction: i % 12 < 5 ? 'DOWN' : 'UP',
    probabilityUp: i % 12 < 5 ? 0.49 : 0.95,
  }));
  const { v3 } = prospectiveMetrics(rows);
  expect(v3.accuracy).toBe(9 / 12);
  expect(v3.brier).toBeLessThan((10 / 12) * (2 / 12));
  expect(assessDeployment(rows)).toMatchObject({
    statisticallySupported: true,
    benchmarks: [
      { side: 'UP', supported: false },
      { side: 'DOWN', supported: true },
    ],
    promotionEligible: false,
    reason: expect.stringContaining('benchmarks'),
  });
});

it('vetoes worse probability loss even with supported gains against both constant sides', () => {
  const rows = strong.map((row, i) => {
    const direction = i % 5 < 3 ? row.outcome : opposite(row.outcome);
    return {
      ...row,
      v2Direction: 'UP',
      direction,
      probabilityUp: direction === 'UP' ? 0.98 : 0.02,
    };
  });
  const { v3 } = prospectiveMetrics(rows);
  expect(v3.accuracy).toBe(0.6);
  expect(v3.brier).toBeCloseTo(0.3844);
  expect(assessDeployment(rows)).toMatchObject({
    statisticallySupported: true,
    benchmarks: [
      { side: 'UP', supported: true },
      { side: 'DOWN', supported: true },
    ],
    promotionEligible: false,
    reason: expect.stringContaining('benchmarks'),
  });
});

it.each([
  { probabilityUp: null },
  { reconstructed: true },
  { synthetic: true },
  { artifactId: 'other-id' },
  { role: 'historical' },
  { valid: false },
])('refuses invalid or nonprospective receipts %p', (patch) => {
  expect(assessDeployment([{ ...strong[0], ...patch }, ...strong.slice(1)])).toMatchObject({
    action: 'rejected',
    promotionEligible: false,
  });
});

it('refuses mixed or missing incumbent versions, including V2-only calls', () => {
  const changed = { ...strong[0], v2Version: 'revised-incumbent', direction: null };
  const mixed = [changed, ...strong.slice(1)];
  expect(assessDeployment(mixed)).toMatchObject({
    action: 'rejected',
    statisticallySupported: false,
    promotionEligible: false,
    reason: expect.stringContaining('incumbent model versions'),
  });
  expect(
    assessDeployment(
      mixed.map((row) => ({ ...row, role: 'active' })),
      1,
      true,
    ).action,
  ).toBe('rolled_back');
  expect(assessDeployment([{ ...strong[0], v2Version: null }, ...strong.slice(1)]).action).toBe(
    'rejected',
  );
});

it('rolls back early on clear degradation', () => {
  const degraded = strong.map((row) => ({
    ...row,
    role: 'active',
    direction: row.v2Direction,
    probabilityUp: probabilityUp(row.v2Direction),
    v2Direction: row.direction,
  }));
  expect(assessDeployment(degraded, 1, true).action).toBe('rolled_back');
  const stable = cohort.map((row) => ({ ...row, role: 'active' }));
  expect(assessDeployment(stable.slice(0, strongCount), 1, true).action).toBe('collecting');
  expect(assessDeployment(stable, 1, true).action).toBe('retained');
});

it('retires only evidenced model faults and preserves ordinary skipped rounds', () => {
  const fault = {
    startsAt: start,
    reason: 'feature_or_inference_error',
    artifactId: 'a'.repeat(64),
    sourceHash: 'b'.repeat(64),
    snapshot: true,
    role: 'shadow',
    valid: false,
    direction: null,
  };
  expect(assessDeployment([fault], 1, false, start).action).toBe('rejected');
  expect(assessDeployment([fault], 1, true, start).action).toBe('rolled_back');
  expect(isOperationalFault(fault, 'c'.repeat(64))).toBe(false);
  for (const gap of [
    { startsAt: start, reason: 'artifact_verification_failed' },
    { ...fault, reason: 'no_original_receipt' },
    { ...fault, artifactId: null },
    { ...fault, sourceHash: null },
    { ...fault, valid: true },
    { ...fault, synthetic: true },
    { ...fault, reconstructed: true },
  ]) {
    expect(assessDeployment([gap], 1, false, start).action).toBe('collecting');
    expect(assessDeployment([gap], 1, true, start).action).toBe('collecting');
  }
});
