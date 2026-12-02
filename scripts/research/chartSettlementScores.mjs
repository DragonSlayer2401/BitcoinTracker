// All scoring is after issuance. Ties at 0.5 abstain on side comparisons.
// The log score has no clipping; a confident wrong endpoint has infinite loss.
const mean = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const finite = (value) => Number.isFinite(value);
const side = (p) => (p === 0.5 ? null : Number(p > 0.5));
const metrics = (pairs) => {
  const sides = pairs.filter(({ p }) => p !== 0.5);
  const log = pairs.map(({ p, y }) => -Math.log(y ? p : 1 - p));
  return {
    n: pairs.length,
    contracts: new Set(pairs.map(({ ticker }) => ticker)).size,
    brier: mean(pairs.map(({ p, y }) => (p - y) ** 2)),
    logLoss: log.some((v) => !finite(v)) ? 'infinite' : mean(log),
    sideCalls: sides.length,
    sideCorrect: sides.filter(({ p, y }) => side(p) === y).length,
    meanProbability: mean(pairs.map(({ p }) => p)),
    observedYes: mean(pairs.map(({ y }) => y)),
  };
};

export const summarizeChartSettlement = (rows) => {
  const summarize = (tag) => {
    const opportunities = rows.filter((row) => row.tags.includes(tag));
    const ids = (items) => [...new Set(items.map((row) => row.ticker))];
    const issued = opportunities.filter((row) => row.available && finite(row.probabilityYes));
    const labeled = opportunities.filter((row) => row.result);
    const scored = issued.filter((row) => row.result);
    const pairs = (model, items) =>
      items.map((row) => ({
        ticker: row.ticker,
        p: model(row),
        y: Number(row.result.result === 'yes'),
      }));
    const chart = (row) => row.probabilityYes;
    const compare = (model) => {
      const eligible = scored.filter((row) => finite(model(row)));
      return { chart: metrics(pairs(chart, eligible)), baseline: metrics(pairs(model, eligible)) };
    };
    const relative = issued.filter(
      (row) => row.currentSide !== null && side(row.probabilityYes) !== null,
    );
    const pairedSide = scored.filter((row) => row.currentSide !== null);
    const pairedCurrentSide = {
      n: pairedSide.length,
      contracts: ids(pairedSide).length,
      currentSideCorrect: pairedSide.filter(
        (row) => row.currentSide === Number(row.result.result === 'yes'),
      ).length,
      chartSideCalls: pairedSide.filter((row) => side(row.probabilityYes) !== null).length,
      chartSideCorrect: pairedSide.filter(
        (row) => side(row.probabilityYes) === Number(row.result.result === 'yes'),
      ).length,
    };
    const behind = relative.filter((row) => side(row.probabilityYes) !== row.currentSide);
    const intervals = scored.filter((row) => row.settlementInterval);
    const wrongSide = labeled.filter(
      (row) => row.currentSide !== null && row.currentSide !== Number(row.result.result === 'yes'),
    );
    const anticipated = behind.filter((row) => row.crossing?.status === 'observed');
    return {
      opportunities: opportunities.length,
      observedContracts: ids(opportunities),
      issued: issued.length,
      withheld: opportunities.length - issued.length,
      reasons: Object.fromEntries(
        [...new Set(opportunities.filter((r) => !r.available).map((r) => r.reason))].map((key) => [
          key,
          opportunities.filter((r) => !r.available && r.reason === key).length,
        ]),
      ),
      labeled: labeled.length,
      scored: scored.length,
      labeledWithheld: labeled.length - scored.length,
      scoredContracts: ids(scored),
      chart: metrics(pairs(chart, scored)),
      pairedCurrentSide,
      pairedZeroDrift: compare((row) => row.zeroDrift),
      pairedArchivedForecast: compare((row) => row.incumbent?.probabilityYes),
      pairedArchivedCurrentSideReferenceMatch: compare((row) =>
        row.incumbent?.anchorAt === row.anchorAt && row.incumbent?.anchorPrice === row.anchor
          ? row.incumbent?.probabilityYes
          : null,
      ),
      settlementPriceMAE: mean(
        scored
          .filter((row) => finite(row.expectedSettlement))
          .map((row) => Math.abs(row.expectedSettlement - row.result.observedPrice)),
      ),
      centralRange: {
        n: intervals.length,
        covered: intervals.filter(
          (r) =>
            r.result.observedPrice >= r.settlementInterval.lower &&
            r.result.observedPrice <= r.settlementInterval.upper,
        ).length,
        meanWidth: mean(
          intervals.map((r) => r.settlementInterval.upper - r.settlementInterval.lower),
        ),
      },
      reliability: [0, 0.2, 0.4, 0.6, 0.8].map((lo, i) => ({
        lower: lo,
        upper: (i + 1) / 5,
        ...metrics(
          pairs(
            chart,
            scored.filter(
              (r) => r.probabilityYes >= lo && (i === 4 || r.probabilityYes < (i + 1) / 5),
            ),
          ),
        ),
      })),
      currentlyBehind: {
        directionalCalls: relative.length,
        calls: behind.length,
        labeled: behind.filter((row) => row.result).length,
        correct: behind.filter(
          (row) => row.result && side(row.probabilityYes) === Number(row.result.result === 'yes'),
        ).length,
        losingCurrentSide: wrongSide.length,
        rescued: behind.filter(
          (row) => row.result && side(row.probabilityYes) === Number(row.result.result === 'yes'),
        ).length,
        subsequentCrossings: anticipated.length,
        leadSeconds: anticipated.map((row) => row.crossing.seconds),
        pairedLosingCurrentSide: relative.filter(
          (row) => row.result && row.currentSide !== Number(row.result.result === 'yes'),
        ).length,
        alreadyCrossedAtCutoff: behind.filter((row) => row.crossing?.status === 'before_decision')
          .length,
        measuredNoCross: behind.filter((row) => row.crossing?.status === 'none').length,
        censored: behind.filter((row) => row.crossing?.status === 'censored').length,
      },
      callsWithObservedSubsequentCrossing: relative.filter(
        (row) => row.crossing?.status === 'observed',
      ).length,
      callsWithCensoredCrossing: relative.filter((row) => row.crossing?.status === 'censored')
        .length,
    };
  };
  return Object.fromEntries(
    ['collectorMinute', 'archivedCheckpoint', 'benchmarkReceipt'].map((tag) => [
      tag,
      summarize(tag),
    ]),
  );
};
