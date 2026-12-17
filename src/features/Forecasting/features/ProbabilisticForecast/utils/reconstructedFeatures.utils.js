// Reuse only the frozen chart observations shared by the archived technical
// record and today's sample, including when the incumbent abstains.
export const reconstructedSchema = 'coinbase-chart-300-v1';

export const reconstructChart = (issue, decisionAt) => {
  const chart =
    issue?.chart?.roundHorizon ?? issue?.forecasts?.find((row) => row.horizonSeconds === 900);
  const anchor = issue?.anchor;
  const readings = chart?.confirmations;
  if (
    issue?.decisionAt !== decisionAt ||
    issue?.series?.sourceId !== 'coinbase-btc-usd' ||
    issue.series.construction !== 'native-minutes' ||
    issue.series.instrument !== 'BTC-USD' ||
    chart?.intervalSeconds !== 300 ||
    chart.horizonSeconds !== 900 ||
    readings?.vwapBasis !== 'five-bar-HLC3-volume-weighted' ||
    !Number.isSafeInteger(anchor?.eventAt) ||
    !Number.isSafeInteger(anchor.availableAt) ||
    // Earlier captures ended one minute before the current closed minute.
    anchor.eventAt % 60000 !== 0 ||
    Math.floor(decisionAt / 60000) * 60000 - anchor.eventAt > 60000 ||
    anchor.eventAt <= 0 ||
    anchor.eventAt > anchor.availableAt ||
    anchor.availableAt > decisionAt ||
    !Number.isFinite(anchor.price) ||
    anchor.price <= 0 ||
    !(readings.candleVwap > 0) ||
    ![
      readings.ema9Change,
      readings.ema9Acceleration,
      readings.obvChange,
      readings.candleVwap,
    ].every(Number.isFinite)
  )
    return null;
  return {
    chart_vwapDistance: Math.log(anchor.price / readings.candleVwap),
    chart_ema9Change: readings.ema9Change / anchor.price,
    chart_ema9Acceleration: readings.ema9Acceleration / anchor.price,
    chart_obvChange: readings.obvChange,
  };
};
