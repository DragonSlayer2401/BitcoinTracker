import { formatPrice } from '@/utils/format.utils';
import { chartPriceSeries } from '../../TechnicalForecast/utils/chartPriceInput.utils';
import {
  contextWords,
  directionLabel,
  readContextAt,
} from '../../ContextualForecast/utils/contextDisplay.utils';
import { buildChartAnnotationSet } from './chartAnnotationContract.utils';

const point = (time, price) => ({ type: 'point', points: [{ time, price }] });
const line = (start, from, end, to) => ({
  type: 'line',
  points: [
    { time: start, price: from },
    { time: end, price: to },
  ],
});

// Historical vertices describe the move as seen at the decision. In particular,
// the end of a leg is never used as the time its reversal became observable.
export const createContextualChartAnnotations = (record, asOf) => {
  const snapshot = readContextAt(record, asOf);
  if (!snapshot || asOf >= snapshot.expiresAt) return null;
  const { technical, decisionAt, issuedAt, price, hypotheses, expiresAt, analogs } = snapshot;
  const { trend, structure, momentum } = technical ?? {};
  const rows = [];
  const mark = (kind, label, explanation, geometry, fields = {}) => {
    if (fields.basis !== 'projected' && geometry.points.some(({ time }) => time > decisionAt))
      return;
    rows.push({
      entityId: [record.round.key, issuedAt, kind, fields.part].join('/'),
      kind,
      label,
      explanation,
      geometry,
      basis: 'observed',
      state: 'observed',
      intervalSeconds: 60,
      detectedAt: decisionAt,
      availableAt: issuedAt,
      ...fields,
    });
  };

  const legs = (trend?.legs ?? []).filter(
    (leg) =>
      leg.startAt < leg.endAt &&
      leg.endAt <= decisionAt &&
      (leg.observedAt == null || leg.observedAt <= decisionAt) &&
      (leg.confirmedAt == null || leg.confirmedAt <= decisionAt),
  );
  for (const leg of legs.slice(-6)) {
    const impulse = leg.kind === 'impulse';
    const description = impulse ? 'Directional impulse' : 'Correction';
    mark(
      impulse ? 'trend-impulse' : 'trend-correction',
      description,
      description + ' from ' + formatPrice(leg.from) + ' to ' + formatPrice(leg.to) + '.',
      line(leg.startAt, leg.from, leg.endAt, leg.to),
      {
        state: leg.confirmedAt == null ? 'provisional' : 'confirmed',
        direction: leg.to > leg.from ? 'bullish' : 'bearish',
        part: leg.startAt,
      },
    );
  }
  if (trend?.stage && trend.stage !== 'unavailable') {
    mark(
      'trend-stage',
      'Trend maturity · ' +
        contextWords(trend.stage) +
        (trend.mature && trend.stage !== 'mature' ? ' · mature' : ''),
      directionLabel(trend.direction) +
        ' structure at the cutoff. Stage alone cannot predict a reversal.',
      { type: 'time-marker', points: [{ time: decisionAt }] },
      { state: trend.stage },
    );
  }
  if (
    ['weakening', 'vulnerable', 'developing_failure', 'confirmed_failure'].includes(
      structure?.state,
    )
  ) {
    mark(
      'structure-weakness',
      'Structure · ' + contextWords(structure.state),
      Number.isFinite(structure.protectedLevel)
        ? 'This level was at risk or already broken at the cutoff.'
        : 'The structure showed signs of weakness at the cutoff.',
      point(decisionAt, structure.protectedLevel ?? price),
      { state: structure.state },
    );
  }
  if (trend?.stage === 'developing_reversal') {
    mark(
      'developing-reversal',
      'Developing reversal',
      'The opposing move had begun to challenge the trend. A reversal was still unconfirmed.',
      point(decisionAt, price),
      { state: 'provisional' },
    );
  }
  const [prior, latest] = legs.filter((leg) => leg.kind === 'impulse').slice(-2);
  if (momentum?.divergence && latest) {
    mark(
      'leg-divergence',
      'Momentum divergence across impulses',
      'Momentum and price progress diverged. The line joins the last two impulse endpoints.',
      line(prior.endAt, prior.to, latest.endAt, latest.to),
    );
  }
  for (const role of ['support', 'resistance']) {
    const boundary = technical?.[role];
    if (!Number.isFinite(boundary?.level)) continue;
    const { contacts, level, breakout } = boundary;
    for (const contact of (contacts ?? []).slice(-2)) {
      if (contact.observedAt > decisionAt) continue;
      mark(
        'level-reaction',
        role === 'support' ? 'Support reaction' : 'Resistance reaction',
        'Test of ' + formatPrice(level) + ' · ' + contextWords(boundary.state) + ' at the cutoff.',
        point(contact.at, contact.price),
        { part: role + '/' + contact.at, evidence: { currentRole: role } },
      );
    }
    if (['failed', 'failed_retest'].includes(breakout?.state)) {
      mark(
        'failed-breakout',
        role === 'support' ? 'Failed breakdown' : 'Failed breakout',
        'Price crossed ' + role + ' and returned through the marked level.',
        point(breakout.returnAt, level),
        { state: breakout.state, part: role },
      );
    }
  }

  const projection = {
    basis: 'projected',
    relevance: 'alternative',
    intervalSeconds: null,
    state: 'experimental',
    evidence: { targetAt: expiresAt, target: snapshot.target },
  };
  for (const direction of ['bullish', 'bearish']) {
    const scenario = hypotheses?.[direction];
    if (!scenario) continue;
    const side = direction === 'bullish' ? 'Bullish' : 'Bearish';
    if (Number.isFinite(scenario.objective)) {
      mark(
        direction + '-scenario',
        side + ' scenario',
        'Illustrative route to the objective by expiry. ' + contextWords(scenario.scenario),
        line(decisionAt, price, expiresAt, scenario.objective),
        {
          ...projection,
          direction,
          invalidation: scenario.condition,
          evidence: {
            ...projection.evidence,
            supporting: scenario.supporting,
            contradicting: scenario.contradicting,
          },
        },
      );
    }
    if (Number.isFinite(scenario.invalidation)) {
      mark(
        'scenario-invalidation',
        side + ' case · invalidation',
        scenario.condition || 'The recorded invalidation level for the ' + direction + ' case.',
        line(decisionAt, scenario.invalidation, expiresAt, scenario.invalidation),
        { ...projection, part: direction },
      );
    }
  }
  if (analogs?.settlementRange) {
    const [lower, upper] = analogs.settlementRange;
    mark(
      'settlement-distribution',
      'Expected closing range',
      '10th to 90th percentile of official closing averages estimated from ' +
        analogs.count +
        ' comparable rounds. The Coinbase chart uses a different price feed.',
      { type: 'band', points: [{ time: expiresAt, lower, upper }] },
      { ...projection, evidence: { ...projection.evidence, basis: 'empirical closing averages' } },
    );
  }
  return buildChartAnnotationSet({
    scope: 'market',
    asOf,
    series: chartPriceSeries['coinbase-btc-usd'],
    provenance: 'original-recording',
    groups: { contextual: rows },
  });
};
