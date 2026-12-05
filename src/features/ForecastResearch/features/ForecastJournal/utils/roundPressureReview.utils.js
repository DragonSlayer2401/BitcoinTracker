import {
  pressureDefinition,
  pressureIntervalMs,
  pressureThresholdBps,
} from '@/features/MarketData/utils/marketPressure.utils';

const summarizeMove = (row) => {
  const up = row.moveBps > 0;
  const volume = row.buyBtc + row.sellBtc;
  const aligned = volume > 0 && (up ? row.buyBtc : row.sellBtc) / volume >= 2 / 3;
  return {
    ...row,
    direction: up ? 'UP' : 'DOWN',
    description: aligned
      ? up
        ? 'exceptional buying pressure'
        : 'exceptional selling pressure'
      : up
        ? 'exceptional upward price move'
        : 'exceptional downward price move',
  };
};

export const reviewMarketPressure = (opening, assessments) => {
  const round = opening?.round;
  const cutoff = opening?.technical?.decisionAt;
  const classified = new Map();
  const priorWindows = new Set();
  const add = (snapshot, at, atCall) => {
    if (
      snapshot?.definition !== pressureDefinition ||
      snapshot.source !== 'coinbase-btc-usd' ||
      !Number.isSafeInteger(snapshot.capturedAt) ||
      snapshot.capturedAt > at ||
      !Array.isArray(snapshot.windows)
    )
      return;
    for (const row of snapshot.windows) {
      if (
        row?.endAt !== row?.startAt + pressureIntervalMs ||
        row.startAt % pressureIntervalMs !== 0 ||
        !Number.isSafeInteger(row.availableAt) ||
        row.availableAt < row.endAt ||
        row.availableAt > snapshot.capturedAt ||
        row.endAt > round.expiresAt ||
        row.endAt < cutoff - 90_000 ||
        !Number.isFinite(row.moveBps) ||
        ![row.buyBtc, row.sellBtc, row.baselineRmsBps].every((n) => Number.isFinite(n) && n >= 0) ||
        row.thresholdBps !== pressureThresholdBps(row.baselineRmsBps)
      )
        continue;
      if (atCall) priorWindows.add(row.endAt);
      const earlier = classified.get(row.endAt);
      // A second recorder may attach an older window. Only the winning opening
      // snapshot proves this evidence was available to the original decision.
      const observableAt = !atCall && row.availableAt <= cutoff ? at : row.availableAt;
      if (!earlier || observableAt < earlier.observableAt)
        classified.set(row.endAt, { ...row, observableAt });
    }
  };
  if (round && Number.isSafeInteger(cutoff)) {
    add(opening.technical.marketPressure, cutoff, true);
    for (const item of assessments) add(item.marketPressure, item.observedAt, false);
  }
  const windows = [...classified.values()].sort((a, b) => a.endAt - b.endAt);
  const moves = windows
    .filter((row) => Math.abs(row.moveBps) >= row.thresholdBps)
    .map(summarizeMove);
  const checkedWindows = windows.filter((row) => row.startAt >= round.startsAt).length;
  const totalWindows = round ? (round.expiresAt - round.startsAt) / pressureIntervalMs : 0;
  const beforeExpected =
    Math.floor(cutoff / pressureIntervalMs) - Math.ceil((cutoff - 90_000) / pressureIntervalMs);
  const postWindows = windows.filter((row) => row.startAt >= cutoff);
  const postExpected = round
    ? round.expiresAt / pressureIntervalMs - Math.ceil(cutoff / pressureIntervalMs)
    : 0;
  const beforeCall = moves.find((row) => priorWindows.has(row.endAt)) ?? null;
  const afterCall = moves.find((row) => row.startAt >= cutoff) ?? null;
  const periodStatus = (move, count, expected) =>
    move ? 'detected' : expected > 0 && count === expected ? 'none-observed' : 'unknown';
  return {
    definition: pressureDefinition,
    status: moves.length
      ? 'detected'
      : totalWindows && checkedWindows === totalWindows
        ? 'none-observed'
        : 'unknown',
    checkedWindows,
    totalWindows,
    beforeCall,
    afterCall,
    beforeCallStatus: periodStatus(beforeCall, priorWindows.size, beforeExpected),
    afterCallStatus: periodStatus(afterCall, postWindows.length, postExpected),
    straddlingCall: moves.find((row) => row.startAt < cutoff && row.endAt > cutoff) ?? null,
    lateReceipt: moves.find((row) => row.endAt <= cutoff && !priorWindows.has(row.endAt)) ?? null,
    firstOpposing:
      moves
        .filter(
          (row) => row.direction !== opening?.decision?.side && row.observableAt < round.expiresAt,
        )
        .sort((a, b) => a.observableAt - b.observableAt)[0] ?? null,
  };
};
