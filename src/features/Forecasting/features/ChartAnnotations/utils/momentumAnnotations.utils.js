import { matchesAnnotationSeries } from './chartAnnotationContract.utils';

const time = (value) => Number.isSafeInteger(value) && value > 0;
const price = (value) => Number.isFinite(value) && value > 0;

// Each tag is emitted where the chart actually classified a confirmation.
// A trained replacement can retain the heuristic explanation for inspection.
const signalContext = (issue, frame, key) => {
  const uses = [];
  for (const { horizonSeconds, signals } of frame.signalUses ?? []) {
    const forecast = issue.forecasts.find(
      (f) => f.horizonSeconds === horizonSeconds && f.intervalSeconds === frame.intervalSeconds,
    );
    const signal = signals.find((entry) => entry.key === key);
    if (forecast && signal)
      uses.push({
        issueAt: issue.decisionAt,
        horizonSeconds,
        mode: forecast.mode,
        relevance: signal.relevance,
        description: signal.description,
      });
  }
  const active = new Set(
    uses.filter((use) => use.mode === 'heuristic').map((use) => use.relevance),
  );
  return { uses, relevance: active.size === 1 ? [...active][0] : 'context' };
};

export const getMomentumAnnotations = (issue, chartEvidence, series) => {
  const rows = [];
  for (const frame of chartEvidence.timeframes) {
    const { indicators, intervalSeconds, barDetectedAt, barIssuedAt } = frame;
    const { barEndAt, availableAt } = indicators;
    if (
      !matchesAnnotationSeries(indicators, series) ||
      indicators.intervalSeconds !== intervalSeconds ||
      !time(barEndAt) ||
      !time(availableAt) ||
      barEndAt > availableAt ||
      availableAt > barIssuedAt ||
      !time(barDetectedAt) ||
      barDetectedAt > barIssuedAt ||
      barIssuedAt > issue.decisionAt
    )
      continue;
    for (const d of indicators.divergences) {
      if (
        !time(d.detectedAt) ||
        d.detectedAt > d.issuedAt ||
        d.issuedAt > issue.decisionAt ||
        !time(d.previousPivotAt) ||
        d.previousPivotAt >= d.pivotAt ||
        d.previousPivotAt > d.previousConfirmedAt ||
        d.pivotAt > d.confirmedAt ||
        Math.max(d.confirmedAt, d.previousConfirmedAt) > d.availableAt ||
        d.availableAt > d.issuedAt ||
        ![d.previousPrice, d.price].every(price) ||
        ![d.previousRsi, d.rsi].every((rsi) => Number.isFinite(rsi) && rsi >= 0 && rsi <= 100)
      )
        continue;
      const { uses, relevance } = signalContext(issue, frame, d.pivotId);
      const label = d.type + ' ' + d.direction + ' RSI divergence';
      const base = {
        entityId: JSON.stringify([d.previousPivotId, d.pivotId]),
        kind: 'divergence-line',
        intervalSeconds,
        detectedAt: d.detectedAt,
        availableAt: d.issuedAt,
        state: 'confirmed',
        direction: d.direction,
        relevance,
        basis: 'observed',
        label,
        explanation:
          'This ' +
          label +
          ' compares two confirmed ' +
          d.kind +
          ' pivots. RSI moved from ' +
          d.previousRsi.toFixed(2) +
          ' to ' +
          d.rsi.toFixed(2) +
          ' while price moved in the opposite direction.',
        evidence: {
          type: d.type,
          kind: d.kind,
          previousPivotId: d.previousPivotId,
          pivotId: d.pivotId,
          previousConfirmedAt: d.previousConfirmedAt,
          confirmedAt: d.confirmedAt,
          inputAvailableAt: d.availableAt,
          horizonEvidence: uses,
          reliability: 'unvalidated',
        },
      };
      rows.push(
        {
          ...base,
          part: 'price',
          geometry: {
            type: 'line',
            points: [
              { time: d.previousPivotAt, price: d.previousPrice },
              { time: d.pivotAt, price: d.price },
            ],
          },
        },
        {
          ...base,
          part: 'rsi',
          geometry: {
            type: 'line',
            panel: 'rsi',
            points: [
              { time: d.previousPivotAt, value: d.previousRsi },
              { time: d.pivotAt, value: d.rsi },
            ],
          },
        },
      );
    }
    const snapshot = {
      intervalSeconds,
      basis: 'observed',
    };
    const histogram = indicators.features.histogram;
    const crossover = histogram.crossover;
    const fading = indicators.momentum.histogramExhaustion;
    const macd = signalContext(issue, frame, 'macd');
    if (
      macd.uses.length &&
      frame.eventTimes?.macd &&
      Number.isFinite(histogram.value) &&
      (['bullish', 'bearish'].includes(crossover) ||
        ['bullish-momentum-fading', 'bearish-momentum-fading'].includes(fading))
    ) {
      const crossed = ['bullish', 'bearish'].includes(crossover);
      rows.push({
        ...snapshot,
        detectedAt: frame.eventTimes.macd.detectedAt,
        availableAt: frame.eventTimes.macd.issuedAt,
        entityId: 'macd:' + barEndAt,
        kind: 'momentum-marker',
        state: crossed ? 'crossed' : 'fading',
        direction: crossed ? crossover : fading.startsWith('bullish') ? 'bullish' : 'bearish',
        relevance: macd.relevance,
        label: crossed ? 'MACD signal-line crossing' : 'MACD momentum fading',
        explanation: crossed
          ? 'The MACD histogram crossed zero on this closed candle.'
          : macd.uses[0].description,
        geometry: {
          type: 'point',
          panel: 'macd',
          points: [{ time: barEndAt, value: histogram.value }],
        },
        evidence: {
          histogram: histogram.value,
          change: histogram.change,
          inputAvailableAt: availableAt,
          horizonEvidence: macd.uses,
        },
      });
    }
    const volume = signalContext(issue, frame, 'volume');
    if (
      volume.uses.length &&
      frame.eventTimes?.volume &&
      price(frame.latestClose) &&
      Number.isFinite(indicators.features.obv.change)
    ) {
      rows.push({
        ...snapshot,
        detectedAt: frame.eventTimes.volume.detectedAt,
        availableAt: frame.eventTimes.volume.issuedAt,
        entityId: 'volume:' + barEndAt,
        kind: 'volume-confirmation',
        state: 'observed',
        direction: indicators.features.obv.change > 0 ? 'bullish' : 'bearish',
        relevance: volume.relevance,
        label: 'Volume confirmation',
        explanation: volume.uses[0].description,
        geometry: { type: 'point', points: [{ time: barEndAt, price: frame.latestClose }] },
        evidence: {
          obvChange: indicators.features.obv.change,
          relativeVolume5To30: indicators.features.relativeVolume5To30.value,
          inputAvailableAt: availableAt,
          horizonEvidence: volume.uses,
        },
      });
    }
  }
  return rows;
};
