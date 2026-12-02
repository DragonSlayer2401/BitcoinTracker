import { createPricePathForecast } from './pricePaths.utils.js';
import { evaluatePricePathEvents } from './pricePathEvents.utils.js';
import { freezeEvidence } from './chartPatterns.utils.js';

/** All boundary questions use the same immutable paths, including a shorter requested duration. */
export const assessPricePaths = (issue, structure, remainingMs) => {
  const pricePaths = createPricePathForecast(issue, structure, { remainingMs });
  const boundaryEvents = evaluatePricePathEvents(pricePaths);
  const remainingEvents =
    remainingMs == null
      ? null
      : remainingMs === boundaryEvents.horizonMs
        ? boundaryEvents
        : evaluatePricePathEvents(pricePaths, { horizonMs: remainingMs });
  return freezeEvidence({ pricePaths, boundaryEvents, remainingEvents });
};
