import { annotationContextMatches, buildChartAnnotationSet } from './chartAnnotationContract.utils';
import { getStructureAnnotations } from './structureAnnotations.utils';
import { getPatternAnnotations } from './patternAnnotations.utils';
import { getForecastAnnotations } from './forecastAnnotations.utils';

export const createMarketChartAnnotations = ({
  issue,
  structure = null,
  chartEvidence = null,
  pricePaths = null,
  asOf = issue?.decisionAt,
  series = issue?.series,
  provenance = issue?.provenance,
}) => {
  const source = { scope: 'market', series, provenance, asOf };
  if (
    issue?.schemaVersion !== 'chart-price-forecast-v2' ||
    !annotationContextMatches(issue, series, provenance, asOf)
  ) {
    return buildChartAnnotationSet({
      ...source,
      groups: {},
      reason: 'matching_chart_issue_unavailable',
    });
  }
  const at = issue.decisionAt;
  const context = {
    issue,
    series,
    provenance,
    asOf: at,
    structure:
      structure?.schemaVersion === 'technical-structure-v1' &&
      annotationContextMatches(structure, series, provenance, at)
        ? structure
        : null,
    chartEvidence:
      chartEvidence?.decisionAt === at &&
      annotationContextMatches(chartEvidence, series, provenance, at)
        ? chartEvidence
        : null,
    pricePaths:
      pricePaths?.schemaVersion === 'technical-price-paths-v1' &&
      pricePaths.decisionAt === at &&
      annotationContextMatches(pricePaths, series, provenance, at) &&
      ['price', 'eventAt', 'availableAt'].every(
        (key) => pricePaths.anchor?.[key] === issue.anchor?.[key],
      )
        ? pricePaths
        : null,
  };
  return {
    ...buildChartAnnotationSet({
      ...source,
      groups: {
        structure: getStructureAnnotations(context),
        pattern: getPatternAnnotations(context),
        forecast: getForecastAnnotations(context),
      },
    }),
    issueAt: at,
    structureAt: context.structure?.decisionAt ?? null,
  };
};
