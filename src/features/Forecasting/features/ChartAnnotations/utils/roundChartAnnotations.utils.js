import { isOpeningTechnicalKnown } from '../../RoundForecast/utils/roundOpeningTiming.utils';
import { buildChartAnnotationSet, matchesAnnotationSeries } from './chartAnnotationContract.utils';
import { getRoundAnnotations } from './roundAnnotations.utils';

export const createRoundChartAnnotations = ({
  opening,
  assessments = [],
  previousAssessment = null,
  asOf,
  series = opening?.technical?.series,
  provenance = opening?.technical?.provenance,
}) => {
  const technical = opening?.technical;
  const visible =
    isOpeningTechnicalKnown(opening, asOf) &&
    matchesAnnotationSeries(technical.series, series) &&
    technical.provenance === provenance;
  const context = { opening, assessments, previousAssessment, asOf, series, provenance };
  return buildChartAnnotationSet({
    scope: 'round-history',
    series: visible ? series : null,
    provenance: visible ? provenance : null,
    asOf,
    groups: visible ? { round: getRoundAnnotations(context) } : {},
    reason: visible ? null : 'matching_round_opening_unavailable',
  });
};
