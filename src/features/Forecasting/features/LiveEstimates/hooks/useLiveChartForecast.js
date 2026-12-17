// @ts-check
import { useEffect, useMemo, useRef, useState } from 'react';
import { isSameKalshiContract } from '@/features/MarketData/utils/kalshi/contract.utils';
import { useTechnicalStructure } from '../../TechnicalForecast/hooks/useTechnicalStructure';
import { INDICATOR_HISTORY_MINUTES } from '../../TechnicalForecast/utils/indicatorHistory.config';
import { createMarketChartAnnotations } from '../../ChartAnnotations/utils/marketChartAnnotations.utils';
import {
  createLiveChartSession,
  assessLivePricePaths,
  projectLiveChartContract,
} from '../utils/liveChartForecast.utils.js';

/** @typedef {import('../utils/liveChartForecast.utils.js').LiveChartFeeds} LiveChartFeeds */
/** @typedef {import('../utils/liveChartForecast.utils.js').LiveChartSample} LiveChartSample */
/** @typedef {{now:number|null, marketData:LiveChartFeeds & {
 * marketAvailableAt?:number,hasContractError?:boolean,structureHistory?:any}, kalshiMarket?:Parameters<typeof projectLiveChartContract>[1],
 * selectedHorizon?:number|null, model?:unknown, modelAvailableAt?:number|null}} ChartRequest */
/** @param {ChartRequest} input */
const useChartSample = ({ now, marketData, model, modelAvailableAt }, observeStructure) => {
  const session = useRef(null);
  const [sample, setSample] = useState(
    /** @type {(LiveChartSample & {chartEvidence?:ReturnType<ReturnType<typeof createLiveChartSession>['getAnnotationEvidence']>})|null} */ (
      null
    ),
  );
  const { candles, candlesReceivedAt, candlesAvailableAt, structureHistory } = marketData;
  useEffect(() => {
    session.current ??= createLiveChartSession({
      captureAnnotations: true,
      indicatorHistoryMinutes: INDICATOR_HISTORY_MINUTES,
      observeStructure,
    });
    const observed = session.current({
      now,
      marketData: {
        candles,
        candlesReceivedAt,
        candlesAvailableAt,
        structureHistory,
      },
      model,
      modelAvailableAt,
    });
    setSample(
      observed && {
        ...observed,
        chartEvidence: session.current.getAnnotationEvidence(),
      },
    );
  }, [
    now,
    candles,
    candlesReceivedAt,
    candlesAvailableAt,
    structureHistory,
    observeStructure,
    model,
    modelAvailableAt,
  ]);
  // Keep a committed issue on screen through a normal clock tick while its successor
  // is being observed. After a clock reversal or a long pause wait for a fresh issue.
  const cutoff = sample?.issue.decisionAt;
  return sample && now >= cutoff && now - cutoff <= 5000 ? sample : null;
};

/** @param {ChartRequest} input */
const useLiveChartForecast = (input) => {
  const { now, kalshiMarket, marketData } = input;
  const { marketAvailableAt, hasContractError } = marketData;
  const previous = useRef(null);
  const observeStructure = useTechnicalStructure();
  const current = useChartSample(input, observeStructure);
  const cutoff = current?.issue.decisionAt;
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
  const chart = current;
  return useMemo(() => {
    const paths = assessment?.paths;
    let annotations = null;
    // Bind the lazy projection to this receipt vintage across later chart ticks.
    const getAnnotations = () =>
      (annotations ??= createMarketChartAnnotations({
        issue: chart.issue,
        structure: chart.structure,
        chartEvidence: chart.chartEvidence,
        pricePaths: paths?.pricePaths,
      }));
    return {
      issue: chart?.issue ?? null,
      projection: assessment?.projection ?? null,
      ...paths,
      ...(chart?.structure && { structure: chart.structure }),
      ...(chart && { getAnnotations }),
    };
  }, [chart, assessment]);
};

export default useLiveChartForecast;
