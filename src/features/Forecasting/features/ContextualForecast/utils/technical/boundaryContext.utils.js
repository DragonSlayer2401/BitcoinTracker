import { getBoundaryCloseEvents } from '../../../TechnicalForecast/utils/boundaryCloseEvents.utils';
import { ZONE_DETECTION } from '../../../TechnicalForecast/zoneDetection.config';
import { change, mean, measureMovement, rangeMean, ratio } from './movementQuality.utils';

// A late history page can raise the entire prefix clock. A local extreme is
// observable from its own bar without waiting for unrelated older candles.
const publishedAt = (bar) =>
  Number.isSafeInteger(bar.barAvailableAt) &&
  bar.barAvailableAt >= bar.endAt &&
  bar.barAvailableAt <= bar.availableAt
    ? bar.barAvailableAt
    : bar.availableAt;

// Current V3 levels without an earlier geometry receipt can inform distance now,
// never a purported earlier break. Use a frozen prior pivot or prior range edge
// for interaction history and refuse crossings in the same publication batch.
const freezeLevel = (bars, pivots, direction, supplied, knownAt, cutoff) => {
  const field = direction > 0 ? 'high' : 'low';
  if (supplied > 0 && Number.isSafeInteger(knownAt))
    return { level: supplied, knownAt, source: 'observed' };
  const prefix = bars.slice(-36, -3);
  if (prefix.length < 3) return { level: supplied ?? null, knownAt: cutoff, source: 'current' };
  const pivot = pivots.findLast(
    (item) =>
      item.kind === field &&
      item.status === 'confirmed' &&
      item.pivotAt >= prefix[0].startAt &&
      item.confirmedAt <= prefix.at(-1).endAt &&
      (item.price - prefix.at(-1).close) * direction >= 0,
  );
  const edge = prefix.reduce((best, row) =>
    (row[field] - best[field]) * direction > 0 ? row : best,
  );
  const level = pivot?.price ?? edge[field];
  const first =
    pivot &&
    pivots.find(
      (item) =>
        item.status === 'confirmed' &&
        item.kind === field &&
        item.price === level &&
        item.pivotAt >= prefix[0].startAt,
    );
  return {
    level,
    knownAt: first?.confirmedAt ?? publishedAt(edge),
    source: first ? 'confirmed_pivot' : 'range_edge',
  };
};

const measureContacts = (bars, level, tolerance, direction) => {
  const contacts = [];
  let touching = false;
  let nearSeconds = 0;
  for (const bar of bars) {
    const touch = bar.low <= level + tolerance && bar.high >= level - tolerance;
    if (touch && !touching) {
      contacts.push({
        at: bar.endAt,
        price: direction > 0 ? bar.high : bar.low,
        observedAt: bar.availableAt,
        rejection: 0,
        recoverySpeed: 0,
        complete: false,
      });
    }
    if (Math.abs(bar.close - level) <= tolerance) nearSeconds += (bar.endAt - bar.startAt) / 1000;
    touching = touch;
    const contact = contacts.at(-1);
    // Compare the contact close plus exactly one follow-up. Otherwise a new
    // contact has had less time to reject and looks mechanically weaker.
    if (!contact || contact.complete) continue;
    contact.complete = bar.endAt > contact.at;
    contact.observedAt = bar.availableAt;
    const response = direction * (level - bar.close);
    if (response > contact.rejection) {
      contact.rejection = response;
      contact.recoverySpeed =
        response / ((bar.endAt - contact.at + bar.endAt - bar.startAt) / 1000);
      contact.reactionAt = bar.endAt;
    }
  }
  return { contacts, nearSeconds };
};

const readBreak = ({ bars, eligible, level, direction, role, scale, relationships, levels }) => {
  const distance = (price) => direction * (price - level);
  const start = eligible.findLastIndex(
    (bar, i) =>
      distance(bar.close) > 0 &&
      distance(eligible[i - 1]?.close ?? bars[bars.indexOf(bar) - 1]?.close) <= 0,
  );
  const none = { direction, at: null, state: 'none' };
  if (start < 0) return none;
  const run = eligible.slice(start);
  const first = run[0];
  const before = bars.slice(0, bars.indexOf(first));
  const events = getBoundaryCloseEvents(
    before.at(-1).close,
    { role, lower: level, upper: level, atr: scale },
    run.map((bar) => ({ ...bar, endMs: bar.endAt })),
  );
  const { reclaimMs: back, heldRetestMs: retest, sustainedBreakMs: sustained } = events;
  const range = first.high - first.low;
  const closeLocation = ratio(
    direction > 0 ? first.close - first.low : first.high - first.close,
    range,
  );
  const wick =
    direction > 0
      ? first.high - Math.max(first.open, first.close)
      : Math.min(first.open, first.close) - first.low;
  const body = ratio(direction * (first.close - first.open), range);
  const relativeVolume = ratio(first.volume, mean(before.slice(-10).map((bar) => bar.volume)));
  const prior = measureMovement(before.slice(-3));
  const last = run.at(-1);
  const beyond = run.filter((bar) => back === null || bar.endAt < back);
  const followThrough = direction * (beyond.at(-1).close - first.close);
  const weak =
    closeLocation !== null &&
    (closeLocation < 0.6 || body < 0.25 || (relativeVolume !== null && relativeVolume < 0.7));
  const exhaustion =
    followThrough <= 0 &&
    ((range > 2 * scale && wick > range * 0.35) || (relativeVolume > 2 && weak));
  const next = levels.filter(
    (value) => value > 0 && distance(value) > 0 && (value - last.close) * direction > 0,
  );
  const returning =
    back !== null &&
    last.endAt - back >= 120000 &&
    measureMovement(run.slice(-3)).efficiency < 0.35;
  const state =
    back !== null
      ? returning
        ? 'consolidating'
        : retest !== null
          ? 'failed_retest'
          : 'failed'
      : retest !== null
        ? 'retest'
        : exhaustion
          ? 'exhaustion'
          : sustained !== null
            ? 'accepted'
            : weak
              ? 'weak'
              : 'developing';
  return {
    state,
    direction,
    at: first.endAt,
    knownAt: first.availableAt,
    preCompression: ratio(prior.range, rangeMean(before.slice(-12, -3))),
    entryVelocity: prior.velocity * direction,
    body,
    closeLocation,
    wick: ratio(wick, range),
    relativeVolume,
    displacement: distance(first.close),
    maxDisplacement: events.maxCloseDisplacement,
    beyondSeconds: (beyond.at(-1).endAt - first.endAt) / 1000,
    followThrough,
    acceptedAt: sustained,
    retestAt: retest,
    returnAt: back,
    returnSeconds: back === null ? null : (back - first.endAt) / 1000,
    higherOpposition:
      relationships.higherDirection === null ? null : relationships.higherDirection * direction < 0,
    nextBoundaryDistance: next.length
      ? Math.min(...next.map((value) => Math.abs(value - last.close)))
      : null,
  };
};

export const analyzeBoundary = ({
  bars,
  pivots,
  price,
  evidence,
  direction,
  cutoff,
  scale,
  relationships,
  frames,
}) => {
  const role = direction > 0 ? 'resistance' : 'support';
  const publication = evidence[role + 'AvailableAt'];
  const supplied =
    publication == null || (Number.isSafeInteger(publication) && publication <= cutoff)
      ? evidence[role]
      : null;
  const frozen = freezeLevel(bars, pivots, direction, supplied, publication, cutoff);
  const { level, knownAt } = frozen;
  const candidates = [
    level,
    supplied,
    ...Object.values(frames)
      .filter((frame) => frame.seconds >= 60)
      .map((frame) => frame[role]),
  ];
  const distant = candidates.filter((value) => value > 0 && (value - price) * direction >= 0);
  const currentLevel = distant.length ? distant.sort((a, b) => direction * (a - b))[0] : null;
  const empty = {
    ...frozen,
    currentLevel,
    tests: 0,
    contacts: [],
    state: 'unavailable',
    breakout: { state: 'none', at: null, direction },
  };
  if (!(level > 0) || !bars.length) return empty;
  const eligible = bars
    .slice(-36)
    .filter((bar) => bar.endAt > knownAt && publishedAt(bar) > knownAt);
  const tolerance = scale * ZONE_DETECTION.acceptanceAtr;
  const { contacts, nearSeconds } = measureContacts(eligible, level, tolerance, direction);
  const latest = contacts.at(-1);
  const prior = contacts.at(-2);
  const gap = change(latest?.at, prior?.at);
  const rejectionChange = latest?.complete ? change(latest.rejection, prior?.rejection) : null;
  const speedChange = latest?.complete ? change(latest.recoverySpeed, prior?.recoverySpeed) : null;
  const approachEnd = latest ? bars.findIndex((bar) => bar.endAt === latest.at) : bars.length;
  const before = bars.slice(0, approachEnd);
  const approach = measureMovement(before.slice(-3));
  const previous = measureMovement(before.slice(-6, -3));
  const changeVelocity = change(approach.velocity, previous.velocity);
  const breakout = readBreak({
    bars,
    eligible,
    level,
    direction,
    role,
    scale,
    relationships,
    levels: candidates,
  });
  const compression =
    contacts.length >= 3 &&
    latest.complete &&
    latest.rejection < prior.rejection &&
    prior.rejection < contacts.at(-3).rejection;
  const displacement = direction * (price - level);
  const last = bars.at(-1);
  const closing = direction * (last.close - level);
  const response = latest && latest.at >= last.startAt && latest.rejection >= scale;
  let state = 'untested';
  if (contacts.length) state = 'tested';
  if (response || rejectionChange > 0) state = 'strong_rejection';
  if (rejectionChange < 0) state = 'weakening';
  if (compression && Math.abs(displacement) < scale) state = 'absorption';
  if (breakout.state !== 'none') {
    state =
      breakout.state === 'retest' || breakout.state === 'accepted'
        ? direction > 0
          ? 'resistance_becoming_support'
          : 'support_becoming_resistance'
        : breakout.state + '_' + (direction > 0 ? 'breakout' : 'breakdown');
  }
  return {
    ...frozen,
    currentLevel,
    state,
    tests: contacts.length,
    contacts: contacts.slice(-6),
    testIntervalSeconds: gap !== null ? gap / 1000 : null,
    rejectionChange,
    speedChange,
    compression,
    nearSeconds,
    distance: -displacement,
    distanceInRanges: ratio(-displacement, scale),
    penetration: Math.max(0, direction * ((direction > 0 ? last.high : last.low) - level)),
    closeDistance: closing,
    opposingResponse: latest?.rejection ?? null,
    approachVelocity: approach.velocity == null ? null : direction * approach.velocity,
    approachAcceleration:
      changeVelocity === null ? null : (direction * changeVelocity) / approach.durationSeconds,
    approachEfficiency: approach.efficiency ?? null,
    approachVolume: approach.volume ?? null,
    breakout,
  };
};
