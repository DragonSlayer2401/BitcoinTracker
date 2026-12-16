import { formatPercent, formatPrice } from '@/utils/format.utils';
import { MARKET_REGIME_DEFAULTS as regime } from '../utils/marketRegime.config';
import {
  REGIME_INDICATOR_DEFAULTS as periods,
  SUPERTREND_WARMUP_BARS,
} from '../utils/regimeIndicators.config';

const points = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : '—');

const efficiencyText = {
  high: 'Most of the move held. The path supports a trend when the other readings agree.',
  low: 'Price retraced much of its movement. A short run is less convincing.',
  mixed: 'The price path gives limited support for a sustained trend.',
};
const choppinessText = {
  high: 'Prices repeatedly covered the same ground. Check whether support and resistance held.',
  low: 'Prices moved with less backtracking. The index cannot tell which direction.',
  mixed: 'The path alone does not clearly distinguish a trend from a range.',
};
const expansionText = {
  compressed: 'The bands are narrow. A breakout is possible in either direction.',
  expanding: 'Wider bands show increasing movement. A breakout still needs directional evidence.',
  abnormal: 'Unusually wide bands call for caution. Volatility alone cannot confirm a crisis.',
  steady: 'Band width shows little evidence of unusual expansion or compression.',
};
const persistenceText = {
  positive: 'Returns tended to continue in the same direction across multiple windows.',
  negative: 'Returns tended to reverse direction across multiple windows.',
  indeterminate: 'No reliable pattern of continuation or reversal appeared across windows.',
};

const CorrelationReadings = ({ readings }) => (
  <div>
    <dt>Return autocorrelation</dt>
    <dd>
      <strong>
        Directional persistence ·{' '}
        {readings.persistence === 'indeterminate'
          ? 'Inconclusive'
          : (readings.persistence ?? 'Warming up')}
      </strong>
      <p>
        {persistenceText[readings.persistence] ??
          'The longer window needs more consecutive closes before we can compare results.'}
      </p>
      {readings.autocorrelation?.length > 0 && (
        <details>
          <summary>Compare return windows and delays</summary>
          <p>
            Each row compares minute returns with earlier returns. Values near zero show little
            linear connection. A one-minute delay can pick up trading noise. Only consistent results
            at longer delays count.
          </p>
          <ul>
            {readings.autocorrelation.map(({ window, lag, value, pairs, significant }) => (
              <li key={`${window}/${lag}`}>
                <strong>
                  {window}m window · {lag}m delay
                </strong>
                <span>
                  {points(value, 3)} · {pairs} pairs ·{' '}
                  {!Number.isFinite(value)
                    ? 'No variation'
                    : significant
                      ? 'Significant'
                      : 'Uncertain'}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </dd>
  </div>
);

const RegimeIndicators = ({ current, barCount }) => {
  const { readings, adxChange, bandwidthChange, expansion } = current;
  const {
    erFast,
    erSlow,
    chop,
    atr,
    normalizedAtr,
    atrPercentile,
    adx,
    plusDi,
    minusDi,
    bandwidth,
    bandwidthPercentile,
    supertrend,
    supertrendSide,
    supertrendBars,
  } = readings;
  return (
    <>
      <h3>Technical indicators</h3>
      <dl className="regime-indicators">
        <div>
          <dt>Kaufman efficiency ratio (ER)</dt>
          <dd>
            <strong>
              {formatPercent(erFast)} over {periods.erFastPeriod}m · {formatPercent(erSlow)} over{' '}
              {periods.erSlowPeriod}m
            </strong>
            <p>{efficiencyText[current.efficiency]}</p>
          </dd>
        </div>
        <div>
          <dt>Choppiness index (CHOP)</dt>
          <dd>
            <strong>
              {points(chop)} / 100 · {periods.chopPeriod}m
            </strong>
            <p>
              {Number.isFinite(chop) ? choppinessText[current.choppiness] : 'No measurable range.'}
            </p>
          </dd>
        </div>
        <div>
          <dt>Average true range (ATR) percentile</dt>
          <dd>
            <strong>
              {formatPrice(atr)} over {periods.atrPeriod}m · {formatPercent(normalizedAtr, 3)} of
              price
            </strong>
            <p>
              {Number.isFinite(atrPercentile)
                ? `Ranked at ${formatPercent(atrPercentile)} against the prior ${periods.percentilePeriod} price-adjusted readings. `
                : 'Collecting prior ranges to rank volatility. '}
              {['elevated', 'extreme'].includes(current.volatility)
                ? 'A larger move is needed to stand out from the noise.'
                : 'The same dollar move matters more in a quiet market.'}
            </p>
          </dd>
        </div>
        <div>
          <dt>Average directional index (ADX)</dt>
          <dd>
            <strong>
              {points(adx)} / 100 · {periods.adxPeriod}m · +DI {points(plusDi)} · −DI{' '}
              {points(minusDi)}
            </strong>
            <p>
              {Number.isFinite(adxChange) && (
                <>
                  Trend strength {adxChange > 0 ? 'rose' : adxChange < 0 ? 'fell' : 'was flat'}
                  {adxChange !== 0 && ` by ${points(Math.abs(adxChange))} points`} in{' '}
                  {regime.changePeriod}m.{' '}
                </>
              )}
              {plusDi === minusDi
                ? 'Upward and downward movement are balanced.'
                : `${plusDi > minusDi ? 'Upward' : 'Downward'} movement is stronger. ADX can lag a turn.`}
            </p>
          </dd>
        </div>
        <div>
          <dt>Bollinger bandwidth</dt>
          <dd>
            <strong>
              {formatPercent(bandwidth, 3)} · {periods.bandwidthPeriod}m
              {Number.isFinite(bandwidthPercentile) &&
                ` · rank ${formatPercent(bandwidthPercentile)}`}
            </strong>
            <p>
              {Number.isFinite(bandwidthChange) &&
                `Width changed by ${points(bandwidthChange * 100, 3)} percentage points in ${regime.changePeriod}m. `}
              {expansionText[expansion] ?? 'Waiting for enough history to compare band widths.'}
            </p>
          </dd>
        </div>
        <div>
          <dt>Supertrend (300, 2)</dt>
          <dd>
            {Number.isFinite(supertrend) ? (
              <>
                <strong>
                  {formatPrice(supertrend)} · {supertrendSide} for {supertrendBars}m
                </strong>
                <p>
                  {['bullish', 'bearish'].includes(current.regime)
                    ? `The broader trend ${current.regime === supertrendSide ? 'agrees with' : 'differs from'} the recent trend.`
                    : 'This broader trend can lag recent price changes.'}
                </p>
              </>
            ) : (
              <p>
                {barCount < SUPERTREND_WARMUP_BARS
                  ? `Warming up. ${barCount} of ${SUPERTREND_WARMUP_BARS} consecutive closes available.`
                  : 'No usable level at this close.'}
              </p>
            )}
          </dd>
        </div>
        <CorrelationReadings readings={readings} />
      </dl>
    </>
  );
};

export default RegimeIndicators;
