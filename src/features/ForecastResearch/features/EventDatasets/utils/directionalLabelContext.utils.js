// @ts-check
import { analyzeMarketStructure } from '../../../../Forecasting/features/TechnicalForecast/utils/marketStructure.utils.js';
import { freezeEvidence } from '../../../../Forecasting/features/TechnicalForecast/utils/chartPatterns.utils.js';
import { getDirectionalEventFrame } from '../../../../Forecasting/features/TechnicalForecast/utils/directionalEventTargets.utils.js';
import {
  directionalLabelVersion,
  getDirectionalAnchor,
} from '../../../../Forecasting/features/TechnicalForecast/utils/directionalFeatures.utils.js';
import { isMarketTime } from '../../../../MarketData/features/MarketSnapshots/utils/marketObservations.utils.js';

const isIndexAnalysis = (analysis, snapshot, version) =>
  analysis?.schemaVersion === version &&
  analysis.decisionAt === snapshot.decisionAt &&
  analysis.provenance === snapshot.provenance &&
  analysis.lookbackMs === snapshot.lookbackMs &&
  analysis.series?.sourceId === 'cf-brti' &&
  analysis.series.instrument === 'BRTI' &&
  analysis.series.currency === 'USD' &&
  analysis.series.construction === 'index-seconds';

/** Seal the reference, trend, zone and formation facts before opening any future prices. */
export const freezeDirectionalDecision = ({
  snapshot,
  snapshotId,
  confirmation,
  structure = null,
}) => {
  if (
    snapshot?.schemaVersion !== 'market-snapshot-v1' ||
    !isMarketTime(snapshot.decisionAt) ||
    snapshot.decisionAt % 1000 !== 0 ||
    !['synthetic-fixture', 'original-recording'].includes(snapshot.provenance) ||
    typeof snapshotId !== 'string' ||
    !/^(sha256:)?[a-f0-9]{64}$/.test(snapshotId) ||
    !isIndexAnalysis(confirmation, snapshot, 'technical-confirmation-v1') ||
    !isIndexAnalysis(confirmation.chart, snapshot, 'chart-patterns-v1')
  )
    throw new TypeError('Expected a same-cutoff BRTI market decision and technical confirmation.');
  const { anchor, anchorReason } = getDirectionalAnchor(snapshot);
  const analysis = structure ?? analyzeMarketStructure(snapshot);
  if (!isIndexAnalysis(analysis, snapshot, 'market-structure-v1'))
    throw new TypeError('Market structure must describe the issued BRTI snapshot.');
  const { decisionAt, provenance } = snapshot;
  const hypotheses = new Map(confirmation.hypotheses.map((item) => [item.id, item.status]));
  const frames = analysis.timeframes.map((frame) =>
    getDirectionalEventFrame(frame, anchor, decisionAt),
  );
  const formations = confirmation.chart.formations.map((formation) => {
    if (
      ![
        formation.firstDetectedAt,
        formation.geometryEndAt,
        formation.geometryIssuedAt,
        formation.geometryAvailableAt,
      ].every((at) => isMarketTime(at) && at <= decisionAt)
    )
      throw new Error('Formation evidence is newer than the issued decision.');
    const { intervalSeconds } = formation;
    const transitions = formation.transitions.filter((entry) => entry.decisionAt === decisionAt);
    if (
      transitions.some((entry) =>
        [entry.barEndAt, entry.inputAvailableAt].some(
          (at) => at !== null && (!isMarketTime(at) || at > decisionAt),
        ),
      )
    )
      throw new Error('Formation transition depends on evidence after its issued decision.');
    return {
      id: formation.id,
      parentId: formation.parentId,
      type: formation.type,
      category: formation.category,
      intervalSeconds,
      regime: frames.find((frame) => frame.intervalSeconds === intervalSeconds)?.direction ?? null,
      confirmation: hypotheses.get(formation.id) ?? null,
      state: formation.state,
      bias: formation.breakDirection ?? formation.bias,
      geometryQuality: formation.geometryQuality,
      firstDetectedAt: formation.firstDetectedAt,
      geometryEndAt: formation.geometryEndAt,
      geometryIssuedAt: formation.geometryIssuedAt,
      expiresAt: formation.expiresAt,
      levels: { upper: formation.levels.upper, lower: formation.levels.lower },
      levelSlopes: { upper: formation.levelSlopes.upper, lower: formation.levelSlopes.lower },
      objectives: { bullish: formation.objectives.bullish, bearish: formation.objectives.bearish },
      overlapGroup:
        confirmation.chart.overlapGroups.find((group) => group.formationIds.includes(formation.id))
          ?.id ?? null,
      transitions: transitions.map(
        ({ state, reason, barEndAt, inputAvailableAt, decisionAt: issuedAt }) => ({
          state,
          reason,
          barEndAt,
          inputAvailableAt,
          issuedAt,
        }),
      ),
    };
  });
  return freezeEvidence({
    labelVersion: directionalLabelVersion,
    decisionAt,
    snapshotId,
    provenance,
    lookbackMs: snapshot.lookbackMs,
    chartVersion: confirmation.chart.schemaVersion,
    confirmationVersion: confirmation.schemaVersion,
    structureVersion: analysis.schemaVersion,
    sourceId: 'cf-brti',
    anchor,
    anchorReason,
    frames,
    formations,
  });
};
