import { ZONE_PREDICTION } from '../zoneDetection.config.js';

// The role and score belong to the resolved zone at this cutoff. Historical event
// labels survive a break in the audit trail, so an event alone cannot cast a vote.
export const isDirectionalZone = (zone) =>
  (zone.classification === 'support' || zone.classification === 'resistance') &&
  zone.classification === zone.currentRole;

export const zoneDistance = (zone, price) => Math.max(0, zone.lower - price, price - zone.upper);

export const zoneRelevance = (zone, price) => {
  if (!isDirectionalZone(zone) || !(zone.atr > 0)) return 0;
  const strength = (zone.strength?.score ?? 0) / 100;
  const confirmation =
    zone.confirmationStatus === 'confirmed' ? 1 : ZONE_PREDICTION.provisionalWeight;
  return (strength * confirmation) / (1 + zoneDistance(zone, price) / zone.atr);
};

export const isNearContestedZone = (zone, price) =>
  zone.classification === 'contested' &&
  zoneDistance(zone, price) <= zone.atr * ZONE_PREDICTION.contestedProximityAtr;

export const eventMatchesZoneRole = (event, zone) => {
  if (!zone || !isDirectionalZone(zone)) return false;
  if (event.type === 'retest' || event.type === 'acceptance')
    return event.side !== zone.currentRole;
  return event.side === zone.currentRole;
};

const reactionPriority = {
  rejection: 1,
  'repeated-rejection': 2,
  retest: 3,
  acceptance: 3,
  'failed-breakout': 4,
  'failed-breakdown': 4,
};

export const getZoneReaction = (zone, events, barEndAt, price, cutoff) => {
  const relevance = zoneRelevance(zone, price);
  if (!relevance || (zone.currentRole === 'support' ? price < zone.lower : price > zone.upper))
    return null;
  let latest = null;
  for (const event of events) {
    if (
      event.zoneId === zone.id &&
      event.barEndAt === barEndAt &&
      event.observedAt <= cutoff &&
      eventMatchesZoneRole(event, zone) &&
      (reactionPriority[event.type] ?? 0) > (reactionPriority[latest?.type] ?? 0)
    )
      latest = event;
  }
  return latest
    ? {
        event: latest,
        side: zone.currentRole === 'support' ? 'bullish' : 'bearish',
        weight: relevance,
        confirmed: zone.confirmationStatus === 'confirmed',
        lower: zone.lower,
        upper: zone.upper,
      }
    : null;
};

export const getPatternZone = (pattern, levels) => {
  const role = pattern.bias === 'bullish' ? 'support' : 'resistance';
  return levels.zones.find(
    (zone) =>
      isDirectionalZone(zone) &&
      zone.currentRole === role &&
      pattern.supportingEvidence.some(
        (id) =>
          id.startsWith(zone.id + ':rejection:') ||
          id.startsWith(zone.id + ':candidate-liquidity-sweep:'),
      ),
  );
};

export const isZoneRejection = (pattern) =>
  pattern?.type === 'bullish-rejection-candle' || pattern?.type === 'bearish-rejection-candle';

export const hasRejectionZone = (pattern, levels) =>
  !isZoneRejection(pattern) || Boolean(getPatternZone(pattern, levels));
