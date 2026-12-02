export default function KalshiModelRules() {
  return (
    <div className="row g-4">
      <section className="col-md-6">
        <h3 className="h6">What the prediction means</h3>
        <p>
          The selected Kalshi Bitcoin event supplies the target and close time. Yes wins when its
          final-minute CF Benchmarks BRTI average, rounded to cents, is at or above the target. No
          wins below it. A tie is Yes. The official Kalshi result determines the score.
        </p>
        <p>
          The countdown ends at the market close, even when settlement is published later. A
          Coinbase last trade does not settle a Kalshi forecast.
        </p>
      </section>
      <section className="col-md-6">
        <h3 className="h6">Independent chart forecast</h3>
        <p>
          Each horizon uses the available BTC price chart. Trend, support and resistance, developing
          patterns, and confirmation from price or candle volume can change the expected move. A
          trained model can issue on horizons with enough matching earlier examples. Otherwise the
          dashboard labels the chart heuristic or reports insufficient evidence.
        </p>
      </section>
      <section className="col-md-6">
        <h3 className="h6">Chart-led settlement</h3>
        <p>
          The official target and close time enter the settlement calculation after the price
          forecast. With an eligible BRTI chart, the projection combines received final-minute
          readings with possible paths for the remaining seconds. The displayed UP and DOWN
          probabilities depend on those assumptions and are uncalibrated. A Coinbase chart can
          provide an independent price outlook while BRTI settlement is unavailable.
        </p>
      </section>
      <section className="col-md-6">
        <h3 className="h6">The final minute</h3>
        <p>
          Received benchmark readings become a known part of the ending average. The remaining
          readings are estimated. Missing readings from elapsed seconds stay uncertain, including
          when the app joins late. A price crossing alone does not mean the settlement average
          crossed.
        </p>
        <p>
          A complete local average uses the observed readings. The dashboard marks the result as
          official when Kalshi publishes it.
        </p>
      </section>
      <div className="col-12 small">
        Sources:{' '}
        <a
          href="https://help.kalshi.com/en/articles/13823838-crypto-markets"
          target="_blank"
          rel="noreferrer"
        >
          Kalshi settlement
        </a>
        {' · '}
        <a
          href="https://docs.kalshi.com/cfbenchmarks/rest-passthrough"
          target="_blank"
          rel="noreferrer"
        >
          Benchmark API access
        </a>
        {' · '}
        <a
          href="https://docs.kalshi.com/api-reference/market/get-market"
          target="_blank"
          rel="noreferrer"
        >
          Market rules and official results
        </a>
      </div>
    </div>
  );
}
