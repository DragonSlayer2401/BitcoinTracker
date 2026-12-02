// @ts-check
import { useEffect, useMemo, useRef, useState } from 'react';
import { isSameKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';
import { useTechnicalStructure } from '../../TechnicalForecast/hooks/useTechnicalStructure';
import { createMarketChartAnnotations } from '../../ChartAnnotations/utils/marketChartAnnotations.utils';
import {
  createLiveChartSession,
  assessLivePricePaths,
  projectLiveChartContract,
} from '../utils/liveChartForecast.utils.js';

/** @typedef {import('../utils/liveChartForecast.utils.js').LiveChartFeeds} LiveChartFeeds */
/** @typedef {import('../utils/liveChartForecast.utils.js').LiveChartSample} LiveChartSample */
/** @param {{now:number|null, marketData:LiveChartFeeds & {
 * marketAvailableAt?:number,hasContractError?:boolean,structureHistory?:any}, kalshiMarket?:Parameters<typeof projectLiveChartContract>[1],
 * model?:unknown, modelAvailableAt?:number|null}} input */
const useLiveChartForecast = ({ now, marketData, kalshiMarket, model, modelAvailableAt }) => {
  const session = useRef(/** @type {ReturnType<typeof createLiveChartSession>|null} */ (null));
  const previous = useRef(null);
  const observeStructure = useTechnicalStructure();
  const [sample, setSample] = useState(
    /** @type {(LiveChartSample & {structure?:ReturnType<typeof observeStructure>,chartEvidence?:ReturnType<ReturnType<typeof createLiveChartSession>['getAnnotationEvidence']>})|null} */ (
      null
    ),
  );
  const {
    presentationBenchmark,
    benchmarkAvailableAt,
    candles,
    candlesAvailableAt,
    chartReferenceBatch,
    structureHistory,
    marketAvailableAt,
    hasContractError,
  } = marketData;
  useEffect(() => {
    session.current ??= createLiveChartSession({ captureAnnotations: true });
    const observed = session.current({
      now,
      marketData: {
        presentationBenchmark,
        benchmarkAvailableAt,
        candles,
        candlesAvailableAt,
        chartReferenceBatch,
      },
      model,
      modelAvailableAt,
    });
    const observedPrices = session.current.getObservedPrices();
    setSample(
      observed && {
        ...observed,
        structure: observeStructure(observedPrices, structureHistory),
        chartEvidence: session.current.getAnnotationEvidence(),
      },
    );
  }, [
    now,
    presentationBenchmark,
    benchmarkAvailableAt,
    candles,
    candlesAvailableAt,
    chartReferenceBatch,
    structureHistory,
    observeStructure,
    model,
    modelAvailableAt,
  ]);
  // Keep a committed issue on screen through a normal clock tick while its successor
  // is being observed. After a clock reversal or a long pause wait for a fresh issue.
  const cutoff = sample?.issue.decisionAt;
  const current = now >= cutoff && now - cutoff <= 5000 ? sample : null;
  const crossedClose = cutoff < kalshiMarket?.expiresAt && now >= kalshiMarket.expiresAt;
  const assessment = useMemo(() => {
    if (!current) return null;
    if (crossedClose)
      return {
        projection: null,
        paths: assessLivePricePaths(current, current.structure, null, undefined, false),
      };
    const last = previous.current;
    if (
      !hasContractError &&
      marketAvailableAt > current.issue.decisionAt &&
      last?.issue === current.issue &&
      isSameKalshiContract(last.market, kalshiMarket)
    ) {
      return last.assessment;
    }
    return {
      projection: projectLiveChartContract(
        current,
        kalshiMarket,
        marketAvailableAt,
        hasContractError,
      ),
      paths: assessLivePricePaths(
        current,
        current.structure,
        kalshiMarket,
        marketAvailableAt,
        hasContractError,
      ),
    };
  }, [current, crossedClose, kalshiMarket, marketAvailableAt, hasContractError]);
  useEffect(() => {
    if (assessment?.projection?.contractTicker)
      previous.current = { issue: current.issue, market: kalshiMarket, assessment };
    else previous.current = null;
  }, [current, kalshiMarket, assessment]);
  return useMemo(() => {
    let annotations = null;
    // Bind the lazy projection to this receipt vintage across later chart ticks.
    const getAnnotations = () =>
      (annotations ??= createMarketChartAnnotations({
        issue: current.issue,
        structure: current.structure,
        chartEvidence: current.chartEvidence,
        pricePaths: assessment?.paths?.pricePaths,
      }));
    return {
      issue: current?.issue ?? null,
      projection: assessment?.projection ?? null,
      ...assessment?.paths,
      ...(current?.structure && { structure: current.structure }),
      ...(current && { getAnnotations }),
    };
  }, [current, assessment]);
};

export default useLiveChartForecast;
