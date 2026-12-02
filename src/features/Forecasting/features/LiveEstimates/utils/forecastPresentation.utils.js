// @ts-check
import { isMarketTime } from '@/features/MarketData/features/MarketSnapshots/utils/marketObservations.utils';
import { freezeEvidence } from '../../TechnicalForecast/utils/chartPatterns.utils';
import { createPresentationDirection } from './presentationDirection.utils';
import { createPresentationMarket } from './presentationMarket.utils';
import { describePresentationSettlement } from './presentationSettlement.utils';

/** Observe immutable, ordered browser cutoffs. Re-selecting a contract at the
 * same instant reuses the already observed, market-only chart and forecasts. */
export const createForecastPresentationTracker = () => {
  const source = createPresentationMarket();
  const direction = createPresentationDirection();
  let previousAt = null;
  let observedMarket;
  let outlook;
  const observe = (request) => {
    const { asOf } = request;
    if (!isMarketTime(asOf) || (previousAt !== null && asOf < previousAt))
      throw new RangeError('Supply chronologically ordered UTC millisecond presentation cutoffs.');
    if (previousAt !== asOf) {
      observedMarket = source.observe(request);
      outlook = direction.observe(observedMarket.market);
      previousAt = asOf;
    }
    const { market, feeds } = observedMarket;
    const { frames, horizons } = outlook;
    const { ticker, position, settlement } = describePresentationSettlement(
      market,
      horizons,
      request,
    );
    return freezeEvidence({
      schemaVersion: 'forecast-presentation-v1',
      asOf,
      ticker,
      position,
      frames,
      horizons,
      feeds,
      settlement,
      versions: {
        ...outlook.versions,
        settlement: settlement.shadow.version,
        incumbent: settlement.incumbent.modelVersion,
        contractRules: settlement.shadow.ruleVersion,
      },
      quality: {
        exclusions: { ...market.quality.exclusions },
        referenceSamples: market.observations.filter((item) => item.kind === 'reference').length,
        unavailableFeeds: feeds.filter((item) => !item.available).length,
        conflictingHorizons: horizons.filter((item) => item.status === 'abstained').length,
      },
      coverage: {
        issued: horizons.filter((item) => item.status === 'issued').length,
        scheduled: horizons.length,
      },
    });
  };
  return { observe };
};
