import { isNextRoundCutoff } from '../../RoundForecast/utils/nextRoundTrend.utils';

const averageWindow = (endAt) => ({
  startAt: endAt - 60_000,
  endAt,
  startInclusive: false,
  endInclusive: true,
  sampleIntervalMs: 1000,
  sampleCount: 60,
});

// A quarter-hour contract is fixed. Neither the issuance lead nor the observation age is fixed.
export const forecastTiming = (round, decisionAt, anchor) => {
  if (
    !isNextRoundCutoff(round, decisionAt) ||
    !Number.isSafeInteger(anchor?.eventAt) ||
    !Number.isSafeInteger(anchor.availableAt) ||
    anchor.eventAt <= 0 ||
    anchor.eventAt > anchor.availableAt ||
    anchor.availableAt > decisionAt
  )
    return null;
  return {
    decisionAt,
    leadMs: round.startsAt - decisionAt,
    horizonMs: round.expiresAt - decisionAt,
    observationAgeMs: decisionAt - anchor.eventAt,
    observationHorizonMs: round.expiresAt - anchor.eventAt,
    openingWindow: averageWindow(round.startsAt),
    closingWindow: averageWindow(round.expiresAt),
  };
};
