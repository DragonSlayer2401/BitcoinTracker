import { formatDateTime, formatPrice } from '@/utils/format.utils';

const percent = (value) => (Number.isFinite(value) ? Math.round(value * 100) + '%' : 'Unavailable');
const money = (value) => (Number.isFinite(value) ? formatPrice(value) : 'Unavailable');
const describe = (value) => value?.replaceAll('_', ' ') ?? 'Unavailable';

const SettlementRanges = ({ distribution, timing }) => {
  const { opening, closing } = distribution;
  const min = Math.min(opening.lower, closing.lower);
  const width = Math.max(opening.upper, closing.upper) - min || 1;
  const x = (price) => 8 + (284 * (price - min)) / width;
  return (
    <div className="mt-2">
      <strong>Estimated BRTI averages</strong>
      <p className="chart-note">
        The bars span the middle 80% of {distribution.count} comparable outcomes. Coverage is
        unvalidated.
      </p>
      {[
        [opening, timing.openingWindow, 'Opening'],
        [closing, timing.closingWindow, 'Closing'],
      ].map(([range, window, label]) => (
        <div key={label}>
          <p className="chart-note">
            {label} minute ending {formatDateTime(window.endAt)} · {money(range.lower)} to{' '}
            {money(range.upper)}
          </p>
          <svg viewBox="0 0 300 12" height="20" width="100%" aria-hidden="true">
            <line x1="8" y1="6" x2="292" y2="6" stroke="var(--tracker-border)" strokeWidth="2" />
            <line
              x1={x(range.lower)}
              y1="6"
              x2={x(range.upper)}
              y2="6"
              stroke="var(--tracker-green)"
              strokeWidth="5"
              strokeLinecap="round"
            />
          </svg>
        </div>
      ))}
      <p className="chart-note">
        Historical movement scenarios ·{' '}
        {distribution.scenarios
          .map(
            (item) =>
              (item.name === 'lowMovement' ? 'Small move' : item.name) + ' ' + percent(item.weight),
          )
          .join(' · ')}
      </p>
    </div>
  );
};

const OpeningEvidence = ({ forecast, compact }) => {
  if (!forecast) return null;
  const { evidence, direction, training, timing, distribution, validationBin } = forecast;
  if (compact)
    return !direction && forecast.reason && forecast.reason !== 'insufficient_training_history' ? (
      <p className="chart-note">V3 unavailable · {describe(forecast.reason)}</p>
    ) : null;
  const readings = evidence?.indicators?.[60]?.values;
  return (
    <div className="small mt-2">
      {!direction && <p className="chart-note">No V3 call · {describe(forecast.reason)}</p>}
      {timing && (
        <p className="chart-note">
          {(timing.horizonMs / 1000).toFixed(1)} seconds to expiration · Coinbase observation{' '}
          {(timing.observationAgeMs / 1000).toFixed(1)} seconds old
        </p>
      )}
      {training && (
        <p className="chart-note">
          {training.algorithm} · {training.count} examples from {formatDateTime(training.start)} to{' '}
          {formatDateTime(training.end)} · Published {formatDateTime(training.publishedAt)}
        </p>
      )}
      {validationBin?.interval && (
        <p className="chart-note">
          Historical UP rate for this probability range · {percent(validationBin.observedUp)} across{' '}
          {validationBin.scored} cases. 95% Wilson interval {percent(validationBin.interval[0])} to{' '}
          {percent(validationBin.interval[1])}.
        </p>
      )}
      {distribution?.status === 'estimated' && (
        <SettlementRanges distribution={distribution} timing={timing} />
      )}
      {forecast.contributions?.length > 0 && (
        <p className="chart-note">
          Largest model effects before calibration ·{' '}
          {forecast.contributions
            .slice(0, 5)
            .map((item) => describe(item.feature) + (item.effect > 0 ? ' ↑ UP' : ' ↓ UP'))
            .join(' · ')}
        </p>
      )}
      {forecast.missingFeatures?.length > 0 && (
        <p className="chart-note">
          Unavailable model inputs · {forecast.missingFeatures.map(describe).join(', ')}
        </p>
      )}
      {evidence?.anchor && (
        <details className="mt-2">
          <summary>Technical evidence at the cutoff</summary>
          <p className="chart-note">
            Regime {describe(evidence.regime)} · volatility {describe(evidence.volatility)} ·
            pattern {describe(evidence.pattern)}
          </p>
          <p className="chart-note">
            Trend strength (ADX) {readings?.adx?.toFixed(1) ?? 'unavailable'} · momentum (RSI){' '}
            {readings?.rsi?.toFixed(1) ?? 'unavailable'} · typical range (ATR){' '}
            {money(readings?.atr)}
          </p>
          <p className="chart-note">
            Support {money(evidence.support)} · resistance {money(evidence.resistance)} ·
            invalidation {money(evidence.invalidation)}
          </p>
          <p className="chart-note">
            Order flow imbalance · Coinbase {percent(evidence.pressure?.spot)} · book{' '}
            {percent(evidence.pressure?.book)} · futures {percent(evidence.pressure?.futures)}
          </p>
          <p className="chart-note">
            Projection gap in volatility units ·{' '}
            {evidence.projectionDisagreement?.toFixed(2) ?? 'Unavailable'}
          </p>
          <p className="chart-note">
            Illustrative path · {describe(evidence.primaryPath)}. The chart hypothesis is{' '}
            {describe(evidence.chartDirection)}.
          </p>
          {['supporting', 'opposing'].map(
            (key) =>
              evidence[key]?.length > 0 && (
                <div key={key} className="chart-note">
                  {key === 'supporting' ? 'Supporting the chart' : 'Opposing the chart'}
                  <ul>
                    {evidence[key].map((item, i) => (
                      <li key={i}>{item}</li>
                    ))}
                  </ul>
                </div>
              ),
          )}
          {distribution?.pattern?.scored > 0 && (
            <p className="chart-note">
              Historical pattern agreement · {percent(distribution.pattern.rate)} across{' '}
              {distribution.pattern.scored} examples
            </p>
          )}
          {distribution?.technicalPaths?.some((path) => path.objective.rate !== null) && (
            <ul>
              {distribution.technicalPaths
                .filter((path) => path.objective.rate !== null)
                .map((path) => (
                  <li key={path.kind + '-' + path.direction}>
                    {describe(path.kind)} · {describe(path.direction)} · objective touched in{' '}
                    {percent(path.objective.rate)} of {path.objective.scored} recorded paths
                  </li>
                ))}
            </ul>
          )}
        </details>
      )}
    </div>
  );
};
export default OpeningEvidence;
