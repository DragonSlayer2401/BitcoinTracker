const strings = (values) =>
  Array.isArray(values) ? values.filter((value) => typeof value === 'string') : [];
const price = (value) => Number.isFinite(value) && value > 0;
const formatPrice = (value) => '$' + value.toLocaleString('en-US', { maximumFractionDigits: 4 });

const getSelectionEvidence = (technical) => {
  const trend = technical?.trend;
  if (!trend) return null;
  if (price(trend.projectedOpen) && price(trend.projectedEndpoint)) {
    const source = trend.method === 'primary_path_trend' ? 'The primary path' : 'The chart';
    return (
      source +
      ' projected ' +
      formatPrice(trend.projectedOpen) +
      ' at the open and ' +
      formatPrice(trend.projectedEndpoint) +
      ' at its last modeled point.'
    );
  }
  const from = trend.comparison?.price ?? trend.comparison?.open;
  const to = trend.comparison?.close ?? technical.anchor?.price;
  if (price(from) && price(to))
    return (
      'The price observations used for the call moved from ' +
      formatPrice(from) +
      ' to ' +
      formatPrice(to) +
      '.'
    );
  if (trend.method === 'single_observation_tie_up')
    return 'Only one price observation was available. The tie rule selected UP.';
  if (trend.method === 'flat_price_tie_up')
    return 'The recorded prices were flat. The tie rule selected UP.';
  return null;
};

export const getOpeningReviewSignals = (technical, side) => {
  const pathEvidence = technical?.pricePaths?.evidence ?? technical?.observedStructure;
  const outlook = pathEvidence?.chartEvidence
    ? pathEvidence.outlook
    : technical?.chart?.roundHorizon?.outlook;
  const chartContext = {
    outlook: outlook ?? null,
    supporting: strings(technical?.thesis?.supporting),
    conflicting: strings(technical?.thesis?.contradicting),
  };
  const selectionEvidence = getSelectionEvidence(technical);
  const chartSide = { bullish: 'UP', bearish: 'DOWN' }[outlook];
  const supporting = [];
  const conflicting = [];
  if (side && chartSide) {
    if (side === chartSide) {
      supporting.push('The chart outlook was ' + outlook + '.', ...chartContext.supporting);
      conflicting.push(...chartContext.conflicting);
    } else {
      conflicting.push('The chart outlook was ' + outlook + '.', ...chartContext.supporting);
    }
  }
  return { selectionEvidence, chartContext, supporting, conflicting };
};
