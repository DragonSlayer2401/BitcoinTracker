import { signed } from '../utils/featureDisplay.utils';

const ContributionWaterfall = ({ baseline, terms, score }) => {
  let total = baseline;
  const segments = [
    { label: 'Baseline', start: 0, end: baseline, value: baseline },
    ...terms.map(({ label, effect }) => {
      const start = total;
      total += effect;
      return { label, start, end: total, value: effect };
    }),
    { label: 'Raw score', start: 0, end: score, value: score },
  ];
  const minimum = Math.min(0, ...segments.map(({ end }) => end));
  const maximum = Math.max(0, ...segments.map(({ end }) => end));
  const position = (number) => ((number - minimum) / (maximum - minimum || 1)) * 100;
  return (
    <figure className="feature-waterfall">
      <figcaption>Contribution waterfall · UP log odds</figcaption>
      <ol>
        {segments.map(({ label, start, end, value }, index) => (
          <li key={label + index}>
            <span>{label}</span>
            <div aria-hidden="true">
              <span className="feature-axis" style={{ left: position(0) + '%' }} />
              <span
                className={value < 0 ? 'feature-fall' : 'feature-rise'}
                style={{
                  left: position(Math.min(start, end)) + '%',
                  right: 100 - position(Math.max(start, end)) + '%',
                }}
              />
            </div>
            <strong>{signed(value)}</strong>
          </li>
        ))}
      </ol>
    </figure>
  );
};
export default ContributionWaterfall;
