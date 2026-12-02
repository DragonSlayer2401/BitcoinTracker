// @ts-check
import { createPatternSession, freezeEvidence } from './chartPatterns.utils.js';
import { assessConfirmation, collectConfirmationEvidence } from './confirmationEvidence.utils.js';
import { analyzeMarketPressure } from './marketPressure.utils.js';
import { prepareStructureFrames } from './marketStructure.utils.js';
import { getProjectedLevels, isClosedPattern } from './patternLifecycle.utils.js';
import { compareStructureTimeframes } from './structureRegimes.utils.js';
import { analyzeTechnicalIndicators } from './technicalIndicators.utils.js';

/** @typedef {import('./marketStructure.utils.js').StructureSnapshot & {
 * freshnessMs?: number, observations?: object[], receiptOnlyObservations?: object[],
 * quality?: {exclusions?: Record<string,number>}
 * }} ConfirmationSnapshot */

const getPatternInvalidation = (formation, bias, endAt) => {
  if (isClosedPattern(formation) || endAt === null || !['bullish', 'bearish'].includes(bias))
    return null;
  const levels = getProjectedLevels(formation, endAt);
  if (!levels) return null;
  const confirmed = formation.state === 'confirmed';
  const bullish = bias === 'bullish';
  const edges = bullish
    ? { adverse: 'lower', broken: 'upper' }
    : { adverse: 'upper', broken: 'lower' };
  const edge = confirmed ? edges.broken : edges.adverse;
  return {
    kind: confirmed ? 'return-across-break' : 'adverse-close',
    comparison: bullish ? (confirmed ? '<=' : '<') : confirmed ? '>=' : '>',
    price: levels[edge],
    endAt,
    slopePerBar: formation.levelSlopes[edge],
    issuedAt: formation.geometryIssuedAt,
  };
};

/** Compose chart and confirmation evidence at one market cutoff. The tracker owns
 * its Phase 3 session so that a caller cannot attach a different decision's chart.
 * @param {import('./marketStructure.utils.js').StructureSeries} [selection] */
export const createTechnicalConfirmationTracker = (selection) => {
  const selectedSeries = selection && { ...selection };
  const session = createPatternSession();
  /** @param {ConfirmationSnapshot} snapshot
   * @param {(frames: ReturnType<typeof prepareStructureFrames>['frames']) => void} [onStructure] */
  const observe = (snapshot, onStructure) => {
    const prepared = prepareStructureFrames(snapshot, selectedSeries);
    const { frames, series } = prepared;
    const indicators = frames.map(analyzeTechnicalIndicators);
    const pressure = analyzeMarketPressure(snapshot);
    const context = compareStructureTimeframes(frames.map(({ frame }) => frame));
    const evidence = frames.map(({ frame }, index) =>
      collectConfirmationEvidence(
        frame,
        indicators[index],
        pressure,
        context.find(({ lower }) => lower.intervalSeconds === frame.intervalSeconds),
      ),
    );
    const chart = session.observe(snapshot, prepared);
    const hypotheses = [];
    for (const [index, { frame }] of frames.entries()) {
      const { intervalSeconds, regime } = frame;
      const availableEvidence = evidence[index];
      if (regime?.measurements) {
        const bias = regime.direction;
        hypotheses.push({
          kind: 'regime',
          id: JSON.stringify([
            chart.structureVersion,
            chart.provenance,
            series,
            chart.lookbackMs,
            intervalSeconds,
            chart.decisionAt,
          ]),
          intervalSeconds,
          bias,
          invalidation: regime.retracementBoundary,
          ...assessConfirmation(bias, false, availableEvidence),
        });
      }
      for (const formation of chart.formations.filter(
        (item) => item.intervalSeconds === intervalSeconds,
      )) {
        // A neutral formation obtains a side only from its own observed closing break.
        const bias = formation.breakDirection ?? formation.bias;
        hypotheses.push({
          kind: 'formation',
          id: formation.id,
          intervalSeconds,
          bias,
          chartState: formation.state,
          invalidation: getPatternInvalidation(formation, bias, frame.endAt),
          ...assessConfirmation(bias, isClosedPattern(formation), availableEvidence),
        });
      }
    }
    onStructure?.(frames);
    return freezeEvidence({
      schemaVersion: 'technical-confirmation-v1',
      calibrationStatus: 'unvalidated',
      decisionAt: chart.decisionAt,
      lookbackMs: chart.lookbackMs,
      provenance: chart.provenance,
      series,
      chart,
      regimes: frames.map(({ frame }) => ({
        intervalSeconds: frame.intervalSeconds,
        regime: frame.regime,
      })),
      context,
      indicators,
      pressure,
      evidence,
      hypotheses,
    });
  };
  return { observe };
};
