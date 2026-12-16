import jStat from 'jstat';

// Newey-West uncertainty for Pearson correlation. Each score is the correlation's
// influence function on one standardized pair. Squared, zero-padded moving sums
// give the Bartlett-weighted covariance sum in a single pass. Keep a white-noise
// floor so a short, highly regular sample cannot claim implausible precision.
const getStandardError = (scores, pairs, lag) => {
  const width = 1 + Math.min(pairs - 1, Math.max(lag, Math.floor(4 * (pairs / 100) ** (2 / 9))));
  let sum = 0;
  let squares = 0;
  for (let i = 0; i < pairs + width - 1; i++) {
    if (i < pairs) sum += scores[i];
    if (i >= width) sum -= scores[i - width];
    squares += sum * sum;
  }
  return Math.max(Math.sqrt(squares / width) / pairs, 1 / Math.sqrt(pairs - 3));
};

const measureCorrelation = (returns, scores, test, rules) => {
  const { window, lag, pairs, critical } = test;
  const start = returns.length - window;
  const reading = { window, lag, pairs, value: null, standardError: null, significant: false };
  let xMean = 0;
  let yMean = 0;
  let movingPairs = 0;
  for (let i = start; i < start + pairs; i++) {
    xMean += returns[i] / pairs;
    yMean += returns[i + lag] / pairs;
    if (returns[i] !== 0 && returns[i + lag] !== 0) movingPairs++;
  }
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (let i = start; i < start + pairs; i++) {
    const x = returns[i] - xMean;
    const y = returns[i + lag] - yMean;
    xx += x * x;
    yy += y * y;
    xy += x * y;
  }
  const xScale = Math.sqrt(xx / pairs);
  const yScale = Math.sqrt(yy / pairs);
  // Constant geometric growth can leave roundoff in differences of logarithms.
  if (Math.min(xScale, yScale) < 1e-12) return reading;
  const value = Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)));
  for (let i = 0; i < pairs; i++) {
    const x = (returns[start + i] - xMean) / xScale;
    const y = (returns[start + i + lag] - yMean) / yScale;
    scores[i] = x * y - (value / 2) * (x * x + y * y);
  }
  const standardError = getStandardError(scores, pairs, lag);
  const significant =
    pairs >= rules.minimumPairs &&
    movingPairs >= pairs / 2 &&
    Math.abs(value) >= rules.minimumCorrelation &&
    Math.abs(value) > critical * standardError;
  return { ...reading, value, standardError, significant };
};

// Lag one alone can reflect bid/ask bounce. Require the same longer lag to
// clear the screen across windows, with no conflicting significant estimates.
// Overlapping windows are a stability check, not independent observations.
const getPersistence = (estimates, windowCount) => {
  if (windowCount < 2) return 'indeterminate';
  const reliable = estimates.filter((row) => row.significant);
  const signs = new Set(reliable.map((row) => Math.sign(row.value)));
  if (signs.size !== 1) return 'indeterminate';
  const confirmed = reliable.some(
    ({ lag }) => lag > 1 && reliable.filter((row) => row.lag === lag).length === windowCount,
  );
  if (!confirmed) return 'indeterminate';
  return reliable[0].value > 0 ? 'positive' : 'negative';
};

export const createReturnAutocorrelation = (rules) => {
  const { returnWindows, returnLags, significanceAlpha } = rules;
  const longest = Math.max(...returnWindows);
  const returns = [];
  const scores = new Float64Array(longest);
  // Two-sided Bonferroni screen over the entire configured family at this
  // cutoff. This is approximate and does not correct for repeated live looks.
  const quantile = 1 - significanceAlpha / (2 * returnWindows.length * returnLags.length);
  const tests = returnWindows.flatMap((window) =>
    returnLags.map((lag) => {
      const pairs = window - lag;
      const critical = jStat.studentt.inv(quantile, pairs - 2);
      return { lag, window, pairs, critical };
    }),
  );
  return (close, previousClose) => {
    if (previousClose !== undefined) {
      returns.push(Math.log(close) - Math.log(previousClose));
      if (returns.length > longest) returns.shift();
    }
    const autocorrelation = tests
      .filter(({ window }) => returns.length >= window)
      .map((test) => measureCorrelation(returns, scores, test, rules));
    const persistence =
      returns.length < longest ? null : getPersistence(autocorrelation, returnWindows.length);
    return { autocorrelation, persistence };
  };
};
