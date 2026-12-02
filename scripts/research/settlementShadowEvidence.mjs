// @ts-check
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { loadEventDatasetSources } from '../../src/services/research/eventDatasets/eventDatasetSources.service.js';
import { KALSHI_OUTCOME_DEFINITION } from '../../src/features/MarketData/utils/kalshi/contract.utils.js';

/** Re-run ingestion against the exact recording pinned in the market panel. The original
 * decimal values and revision metadata are available only from the recorded payloads. */
export const readShadowEvidence = async (directories, quality, provenance) => {
  if (!directories?.length) return { records: [], sources: [] };
  const captured = await loadEventDatasetSources({
    kalshiDirectories: directories,
    synthetic: provenance === 'synthetic-fixture',
  });
  const pinned = quality.sources.filter(
    (entry) => entry.sourceKind === 'kalshi' && entry.status === 'verified',
  );
  const missing = new Map(pinned.map((source) => [source.sourceId, source]));
  const errorMessage =
    'Settlement evidence must match the verified Kalshi capture sources of this panel';
  assert.ok(
    missing.size === pinned.length && captured.sources.length === directories.length,
    errorMessage,
  );
  for (const source of captured.sources) {
    const expected = missing.get(source.sourceId);
    assert.ok(
      expected &&
        source.status === 'verified' &&
        source.provenance === provenance &&
        expected.provenance === provenance &&
        source.contentDigest === expected.contentDigest,
      errorMessage,
    );
    missing.delete(source.sourceId);
  }
  assert.equal(missing.size, 0, errorMessage);
  return {
    records: captured.records,
    sources: captured.sources.map((source) => ({
      id: source.sourceId,
      sha256: source.contentDigest,
    })),
  };
};

export const getShadowEvidence = ({ records }, checkpoint) => {
  const cutoff = checkpoint.cutoffAt ?? checkpoint.requestedAt;
  const windowStart = checkpoint.expiresAt - 60_000;
  const observations = [];
  let contract = null;
  let contractRecordId = null;
  let evidenceReason = 'contract_evidence_unavailable';
  let latestUpdate = -1;
  let latestIdentity = null;
  for (const record of records) {
    // Source records are ordered by first local availability and capture ordinal.
    if (record.availableAt > cutoff) break;
    const normalized = record.normalized;
    for (const observation of normalized.observations ?? []) {
      if (
        observation.sourceCalculatedAt > windowStart &&
        observation.sourceCalculatedAt <= checkpoint.expiresAt &&
        observation.firstSeenAt <= cutoff
      )
        observations.push({
          ...observation,
          provenance: record.provenance,
          availableAt: record.availableAt,
        });
    }
    const markets = normalized.market ? [normalized] : (normalized.records ?? []);
    for (const { market } of markets) {
      if (market?.ticker !== checkpoint.ticker) continue;
      const update = market.lifecycle.providerUpdatedAt;
      if (Number.isSafeInteger(update) && update < latestUpdate) continue;
      contractRecordId = record.id;
      contract = null;
      const spec = market.specification;
      if (Number.isSafeInteger(update) && update > latestUpdate && update <= record.receivedAt) {
        latestUpdate = update;
        latestIdentity = null;
        evidenceReason = null;
      }
      if (
        market.sourceId !== 'kalshi-trade-api-v2' ||
        market.receivedAt !== record.receivedAt ||
        market.lifecycle.observedAt !== market.receivedAt ||
        !Number.isSafeInteger(update) ||
        update > market.receivedAt ||
        spec?.receivedAt !== market.receivedAt ||
        market.finalOutcome ||
        market.reportedResult
      ) {
        evidenceReason = 'unusable_contract_vintage';
        continue;
      }
      // The recorder's ruleVersion hashes raw text, strike type and series metadata.
      // Compare the normalized calculation and authority too. Per-poll retrieval clocks
      // can advance without changing the exchange's provider revision.
      const identity = [
        market.ruleVersion,
        market.eventTicker,
        market.seriesTicker,
        market.reference,
        market.lifecycle.opensAt,
        market.lifecycle.tradingClosesAt,
        market.lifecycle.state,
        spec.version,
        spec.marketTicker,
        spec.eventTicker,
        spec.seriesTicker,
        spec.currency,
        spec.timestampUnit,
        spec.target,
        spec.referenceSource,
        spec.ruleText,
        spec.comparison,
        spec.tieResult,
        spec.rounding,
        spec.referenceWindow,
        spec.closingWindow,
        spec.timestamps,
        spec.expirationRule,
        spec.outcomeRulesVerified,
        spec.contingency,
      ];
      if (evidenceReason === 'unusable_contract_vintage') continue;
      if (
        (latestIdentity !== null && !isDeepStrictEqual(identity, latestIdentity)) ||
        evidenceReason === 'conflicting_contract_vintage'
      ) {
        evidenceReason = 'conflicting_contract_vintage';
        continue;
      }
      latestUpdate = update;
      latestIdentity = identity;
      evidenceReason = null;
      contract = {
        ticker: market.ticker,
        eventTicker: market.eventTicker,
        seriesTicker: market.seriesTicker,
        status: market.lifecycle.state,
        receivedAt: market.receivedAt,
        startsAt: market.lifecycle.opensAt,
        expiresAt: market.lifecycle.tradingClosesAt,
        target: Number(market.reference.openingLevel),
        comparison: spec.comparison,
        roundDigits: spec.rounding?.decimalPlaces,
        rulesVerified: spec.outcomeRulesVerified,
        outcomeDefinition: KALSHI_OUTCOME_DEFINITION,
        specification: spec,
      };
    }
  }
  return { contract, contractRecordId, observations, evidenceReason };
};
