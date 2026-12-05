import { matchesMarketIdentity } from '../../MarketSnapshots/utils/marketObservations.utils';
import { formatDateTime, formatPrice } from '@/utils/format.utils';
import {
  getDrawableEngineAnnotations,
  getEngineAnnotationSeries,
  getEngineAxisEnd,
  getVisibleEngineAnnotations,
} from './engineAnnotationSeries.utils';

const MINUTE = 60_000;
const GREEN = '#4de6a2';
const RED = '#ff7a88';
const AVERAGE_COLOR = '#80c7ff';
const SIGNAL_COLOR = '#f0c577';
const RSI_COLOR = '#c5a4ff';
const AXIS_COLOR = '#afc3b6';

const getChartLayout = (chartHeight, indicatorPanes, priceAxisWidth = 80) => {
  const indicatorCount = indicatorPanes.length;
  const height = Number.isFinite(chartHeight) && chartHeight > 0 ? chartHeight : 400;
  const top = Math.min(8, height * 0.025);
  const bottom = Math.min(26, height * 0.09);
  const gap = Math.min(8, height * 0.015);
  const available = height - top - bottom - gap * indicatorCount;
  const priceFraction = indicatorCount === 2 ? 0.52 : indicatorCount === 1 ? 0.7 : 1;
  // ECharts keeps an active drag on its grid model. Stable slot IDs preserve it across updates.
  const grid = [
    { id: 'grid-0', top, left: 8, right: priceAxisWidth, height: available * priceFraction },
  ];
  const indicatorPanels = [];
  let nextTop = top + grid[0].height + gap;
  indicatorPanes.forEach((id, index) => {
    const panelHeight = (available * (1 - priceFraction)) / indicatorCount;
    const plotInset = Math.min(6, panelHeight * 0.07);
    const bottomInset = Math.min(4, panelHeight * 0.05);
    const headerHeight = Math.min(18, panelHeight * 0.3);
    // DOM headers and ECharts plots share these bounds, with space for both endpoint labels.
    indicatorPanels.push({
      id,
      label: id === 'macd' ? 'MACD (12, 26, 9)' : 'RSI (14)',
      top: nextTop,
      height: panelHeight,
      headerHeight,
    });
    grid.push({
      id: `grid-${index + 1}`,
      // Keep the top tick below the opaque DOM header.
      top: nextTop + headerHeight + plotInset,
      left: 8,
      right: priceAxisWidth,
      height: panelHeight - headerHeight - plotInset - bottomInset,
      show: true,
      backgroundColor: id === 'macd' ? '#0d171b' : '#171320',
      borderColor: id === 'macd' ? '#2a3944' : '#3a3049',
      borderWidth: 1,
    });
    nextTop += panelHeight + gap;
  });
  return { grid, indicatorPanels };
};

function getIndicatorData(points, key, interval) {
  const data = [];
  points.forEach((point, index) => {
    const previous = points[index - 1];
    // Indicators must not bridge missing candle intervals or fill their warm-up periods.
    if (previous && point.time - previous.time > interval) {
      data.push({ value: [previous.time + interval, null] });
    }
    data.push({ value: [point.time, Number.isFinite(point[key]) ? point[key] : null] });
  });
  return data;
}

function getIndicatorLine({ id, name, points, key, color, axisIndex, interval }) {
  return {
    id,
    name,
    type: 'line',
    xAxisIndex: axisIndex,
    yAxisIndex: axisIndex,
    data: getIndicatorData(points, key, interval),
    showSymbol: false,
    connectNulls: false,
    smooth: false,
    clip: true,
    lineStyle: { color, width: 1.3 },
    itemStyle: { color },
    emphasis: { disabled: true },
  };
}

const hasPricePoint = (point) =>
  Number.isFinite(point?.time) && Number.isFinite(point?.price) && point.price > 0;

function getVerticalMarks(annotations, comparisonTime, hasDeadline, deadline) {
  return [
    ...(hasDeadline
      ? [{ xAxis: deadline, lineStyle: { color: AXIS_COLOR, type: 'dashed', width: 1 } }]
      : []),
    ...annotations
      .filter((annotation) => annotation?.type === 'vertical' && Number.isFinite(annotation.time))
      .map((annotation) => ({
        name: annotation.label || 'Vertical line',
        xAxis: annotation.time,
        lineStyle: { color: annotation.color || AVERAGE_COLOR, width: 1, type: 'solid' },
      })),
    ...(Number.isFinite(comparisonTime)
      ? [
          {
            name: 'Comparison',
            xAxis: comparisonTime,
            lineStyle: { color: RSI_COLOR, type: 'dotted', width: 1.5 },
          },
        ]
      : []),
  ];
}

const getMarkLine = (data) => ({
  silent: true,
  symbol: 'none',
  label: { show: false },
  data,
});

/** Keep a selected time window inside the loaded chart, with at least one minute visible. */
export function getChartZoomRange(range, startTime, endTime) {
  const fullSpan = endTime - startTime;
  if (
    !range ||
    !Number.isFinite(range.startTime) ||
    !Number.isFinite(range.endTime) ||
    range.endTime <= range.startTime ||
    fullSpan <= 0
  ) {
    return { startTime, endTime };
  }
  const span = Math.min(fullSpan, Math.max(MINUTE, range.endTime - range.startTime));
  const center = (range.startTime + range.endTime) / 2;
  const start = Math.max(startTime, Math.min(endTime - span, center - span / 2));
  return { startTime: start, endTime: start + span };
}

// Keep absent observations visible, using the actual cadence of the selected price feed.
export function getObservedLineData(readings, cadence = MINUTE) {
  const data = [];
  const inspectionIndexes = [];
  readings.forEach((reading, index) => {
    const previous = readings[index - 1];
    const next = readings[index + 1];
    if (previous && reading.time - previous.time > cadence) {
      data.push({ value: [previous.time + cadence, null] });
    }
    inspectionIndexes.push(data.length);
    data.push({
      value: [reading.time, reading.price],
      sampleCount: reading.sampleCount,
      source: reading.source,
      symbolSize:
        (!previous || reading.time - previous.time > cadence) &&
        (!next || next.time - reading.time > cadence)
          ? 5
          : 0,
    });
  });
  return { data, inspectionIndexes };
}

export function getCandleDescription(candle) {
  return `${formatDateTime(candle.time)}–${formatDateTime(candle.endTime)} · Coinbase BTC/USD · Open ${formatPrice(candle.open)}, high ${formatPrice(candle.high)}, low ${formatPrice(candle.low)}, close ${formatPrice(candle.close)} · ${candle.isPartial ? `${candle.sampleCount}/${candle.expectedSampleCount} completed minute candles · Incomplete interval` : 'Completed candle'}`;
}

export function getPriceChartOption({
  readings,
  candles,
  view,
  target,
  startTime,
  endTime,
  deadline,
  zoomRange,
  indicators = null,
  showMacd = false,
  showRsi = false,
  showEma = false,
  annotations = [],
  engineAnnotations = [],
  selectedEngineId = null,
  markingDetail = 'focused',
  isDrawing = false,
  candleMinutes = 1,
  comparisonTime = null,
  chartHeight = 400,
  currentReading = null,
  currentPriceStatus = 'unavailable',
  source = 'coinbase',
}) {
  if (source !== 'coinbase') throw new TypeError('Select Coinbase BTC/USD for the price chart.');
  readings = readings.filter((row) => matchesMarketIdentity(row, 'coinbase-btc-usd'));
  candles = candles.filter((row) => matchesMarketIdentity(row, 'coinbase-btc-usd'));
  if (currentReading && !matchesMarketIdentity(currentReading, 'coinbase-btc-usd'))
    currentReading = null;
  const sourceName = 'Coinbase BTC/USD';
  const hasDeadline = Number.isFinite(deadline) && deadline > startTime;
  const indicatorPanes = [...(showMacd ? ['macd'] : []), ...(showRsi ? ['rsi'] : [])];
  const panes = ['price', ...indicatorPanes];
  const drawable = getDrawableEngineAnnotations(engineAnnotations, source, panes);
  const observedEnd = hasDeadline ? Math.max(endTime, deadline) : endTime;
  const overview = getVisibleEngineAnnotations(
    drawable,
    { startTime, endTime: getEngineAxisEnd(drawable, observedEnd) },
    markingDetail,
    selectedEngineId,
  );
  const overviewEndTime = getEngineAxisEnd(overview.annotations, observedEnd);
  const requestedRange = getChartZoomRange(zoomRange, startTime, overviewEndTime);
  const isZoomed = requestedRange.startTime > startTime || requestedRange.endTime < overviewEndTime;
  const latestPoint = (view === 'candles' ? candles : readings).at(-1);
  // Let Reset show the full forecast. During a drag, the last plotted price sets the pan limit.
  let axisEndTime = overviewEndTime;
  if (isZoomed && latestPoint) {
    const span = Math.min(
      requestedRange.endTime - requestedRange.startTime,
      Math.max(MINUTE, latestPoint.time - startTime),
    );
    const padding = Math.min(MINUTE, Math.round(span * 0.05));
    axisEndTime = Math.min(overviewEndTime, latestPoint.time + padding);
  }
  const visibleRange = getChartZoomRange(zoomRange, startTime, axisEndTime);
  const engine = isZoomed
    ? getVisibleEngineAnnotations(drawable, visibleRange, markingDetail, selectedEngineId)
    : overview;
  const isVisibleTime = (time) => time >= visibleRange.startTime && time <= visibleRange.endTime;
  const hasTarget = Number.isFinite(target) && target > 0;
  const hasCurrentPrice =
    hasPricePoint(currentReading) &&
    currentReading.price <= 1_000_000_000 &&
    currentReading.time > 0 &&
    currentReading.time <= endTime;
  const currentPriceColor = currentPriceStatus === 'live' ? '#2563eb' : '#5b665e';
  const lastPoint = readings.at(-1);
  const isPriceRising = !lastPoint || lastPoint.price >= readings[0].price;
  const lineColor = isPriceRising ? GREEN : RED;
  const colors = isPriceRising ? '77, 230, 162' : '255, 122, 136';
  const prices = readings
    .filter((reading) => isVisibleTime(reading.time))
    .map((reading) => reading.price);
  for (const price of engine.price) prices.push(price);
  if (view === 'candles') {
    candles
      .filter((candle) => isVisibleTime(candle.time))
      .forEach((candle) => prices.push(candle.low, candle.high));
  }
  // The Coinbase chart keeps the selected Kalshi threshold visible even when inspecting history.
  if (hasTarget) prices.push(target);
  // Keep the latest spot price visible even while inspecting a historical time window.
  // This reference affects only the price scale; it never becomes an observed candle or sample.
  if (hasCurrentPrice) prices.push(currentReading.price);
  const minimum = prices.length ? Math.min(...prices) : 0;
  const maximum = prices.length ? Math.max(...prices) : 1;
  const padding = Math.max((maximum - minimum) * 0.15, maximum * 0.00015);
  const lineData = getObservedLineData(readings, MINUTE);
  lineData.data.forEach((point) => (point.source = 'coinbase'));
  const candleInterval =
    (Number.isFinite(candleMinutes) && candleMinutes > 0 ? candleMinutes : 1) * MINUTE;
  // A candle is drawn at its start, while its closing value appears on the line at its end.
  const indicatorPoints = (indicators?.points ?? [])
    .map((point) => ({ ...point, time: point.time + (view === 'line' ? candleInterval : 0) }))
    .filter((point) => Number.isFinite(point.time) && point.time <= endTime);
  const chartAnnotations = Array.isArray(annotations) ? annotations : [];
  const verticalMarks = getVerticalMarks(chartAnnotations, comparisonTime, hasDeadline, deadline);
  const { grid, indicatorPanels } = getChartLayout(chartHeight, indicatorPanes);
  const priceRange = maximum - minimum + padding * 2;
  const haveNearbyPriceLabels =
    hasTarget &&
    hasCurrentPrice &&
    (Math.abs(target - currentReading.price) / priceRange) * grid[0].height < 26;
  const targetLabelOffset = haveNearbyPriceLabels ? (target >= currentReading.price ? -13 : 13) : 0;
  const marks = {
    markLine: getMarkLine([
      ...(hasTarget
        ? [
            {
              name: 'Kalshi target',
              yAxis: target,
              lineStyle: { color: SIGNAL_COLOR, type: 'dashed', width: 1.5 },
              label: {
                show: true,
                position: 'end',
                formatter: formatPrice(target),
                color: '#181c14',
                backgroundColor: SIGNAL_COLOR,
                borderColor: SIGNAL_COLOR,
                borderWidth: 1,
                borderRadius: 3,
                padding: [3, 5],
                fontSize: 11,
                fontWeight: 600,
                distance: 3,
                offset: [0, targetLabelOffset],
              },
            },
          ]
        : []),
      ...verticalMarks,
      ...chartAnnotations
        .filter(
          (annotation) =>
            annotation?.type === 'horizontal' &&
            Number.isFinite(annotation.price) &&
            annotation.price > 0,
        )
        .map((annotation) => ({
          name: annotation.label || 'Horizontal line',
          yAxis: annotation.price,
          lineStyle: { color: annotation.color || AVERAGE_COLOR, type: 'solid', width: 1 },
          label: {
            show: true,
            position: 'end',
            formatter: formatPrice(annotation.price),
            color: annotation.color || AVERAGE_COLOR,
            backgroundColor: '#101814',
            borderColor: annotation.color || AVERAGE_COLOR,
            borderWidth: 1,
            borderRadius: 2,
            padding: [2, 4],
            fontSize: 11,
            distance: 3,
          },
        })),
      ...(hasCurrentPrice
        ? [
            {
              name:
                currentPriceStatus === 'live'
                  ? `Current ${sourceName} price`
                  : `Last observed ${sourceName} price`,
              yAxis: currentReading.price,
              lineStyle: { color: currentPriceColor, type: 'dashed', width: 1 },
              label: {
                show: true,
                position: 'end',
                formatter: formatPrice(currentReading.price),
                color: '#ffffff',
                backgroundColor: currentPriceColor,
                borderColor: currentPriceColor,
                borderWidth: 1,
                borderRadius: 2,
                padding: [2, 4],
                fontSize: 11,
                fontWeight: 600,
                distance: 3,
                offset: [0, -targetLabelOffset],
              },
            },
          ]
        : []),
    ]),
  };
  const observedSeries =
    view === 'candles'
      ? {
          id: 'observed-candles',
          name: `${sourceName} ${candleInterval / MINUTE}-minute candles`,
          type: 'candlestick',
          xAxisIndex: 0,
          yAxisIndex: 0,
          layout: 'horizontal',
          dimensions: ['time', 'open', 'close', 'low', 'high'],
          encode: { x: 'time', y: ['open', 'close', 'low', 'high'] },
          data: candles.map((candle) => ({
            value: [candle.time, candle.open, candle.close, candle.low, candle.high],
            candle,
            itemStyle: { opacity: candle.isPartial ? 0.65 : 1 },
          })),
          // ECharts measures the actual time-axis band, so bodies widen with the candle interval
          // and zoom instead of remaining a fixed pixel width.
          barMaxWidth: 26,
          barMinWidth: 1,
          clip: true,
          itemStyle: {
            color: GREEN,
            color0: RED,
            borderColor: GREEN,
            borderColor0: RED,
            borderColorDoji: '#afc3b6',
          },
          ...marks,
        }
      : {
          id: 'observed-price',
          name: sourceName,
          type: 'line',
          xAxisIndex: 0,
          yAxisIndex: 0,
          data: lineData.data,
          showSymbol: true,
          symbolSize: 5,
          smooth: false,
          connectNulls: false,
          lineStyle: { color: lineColor, width: 2 },
          itemStyle: { color: lineColor },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: `rgba(${colors}, 0.3)` },
                { offset: 1, color: `rgba(${colors}, 0)` },
              ],
            },
          },
          ...marks,
        };
  const axisIndexes = grid.map((_, index) => index);
  const xAxis = grid.map((_, index) => ({
    // Axis identities follow their slots because series and zoom reference numeric indexes.
    id: `time-${index}`,
    gridIndex: index,
    type: 'time',
    min: startTime,
    max: axisEndTime,
    splitNumber: 4,
    axisLine: { lineStyle: { color: '#2c3b33' } },
    axisTick: { show: false },
    axisLabel: {
      show: index === grid.length - 1,
      color: AXIS_COLOR,
      fontSize: 10,
      hideOverlap: true,
      formatter: (time) =>
        new Date(time).toLocaleTimeString('en-US', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }),
    },
    axisPointer: {
      show: true,
      snap: true,
      label: { show: index === grid.length - 1, formatter: ({ value }) => formatDateTime(value) },
    },
    splitLine: { show: false },
  }));
  const valueAxis = {
    type: 'value',
    position: 'right',
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: AXIS_COLOR, fontSize: 10, hideOverlap: true },
    axisPointer: { show: true, snap: false, label: { show: true } },
    splitLine: { lineStyle: { color: '#24332b', type: 'dashed' } },
  };
  const macdValues = indicatorPoints
    .filter((point) => isVisibleTime(point.time))
    .flatMap((point) => [point.macd, point.signal, point.histogram])
    .filter(Number.isFinite);
  for (const value of engine.macd) macdValues.push(value);
  const macdMinimum = Math.min(0, ...macdValues);
  const macdMaximum = Math.max(0, ...macdValues);
  const macdPadding = Math.max((macdMaximum - macdMinimum) * 0.12, 0.01);
  const yAxis = [
    {
      ...valueAxis,
      id: 'value-price',
      gridIndex: 0,
      min: minimum - padding,
      max: maximum + padding,
      splitNumber: 4,
      axisLabel: { ...valueAxis.axisLabel, formatter: formatPrice },
      axisPointer: {
        ...valueAxis.axisPointer,
        label: { show: true, formatter: ({ value }) => formatPrice(value) },
      },
    },
    ...indicatorPanes.map((pane, index) => ({
      ...valueAxis,
      id: `value-${index + 1}`,
      gridIndex: index + 1,
      name: '',
      min: pane === 'rsi' ? 0 : macdMinimum - macdPadding,
      max: pane === 'rsi' ? 100 : macdMaximum + macdPadding,
      splitNumber: 2,
      axisLabel: {
        ...valueAxis.axisLabel,
        // Keep endpoint text inside the plot instead of across the pane dividers.
        verticalAlignMinLabel: 'bottom',
        verticalAlignMaxLabel: 'top',
        showMinLabel: true,
        showMaxLabel: true,
        formatter: (value) => Number(value).toFixed(pane === 'rsi' ? 0 : 2),
      },
      axisPointer: { ...valueAxis.axisPointer, label: { show: true, precision: 2 } },
    })),
  ];
  const indicatorSeries = [];
  if (showEma) {
    for (const [key, name, color] of [
      ['ema9', 'EMA 9', AVERAGE_COLOR],
      ['ema21', 'EMA 21', SIGNAL_COLOR],
    ]) {
      indicatorSeries.push(
        getIndicatorLine({
          id: key,
          name,
          points: indicatorPoints,
          key,
          color,
          axisIndex: 0,
          interval: candleInterval,
        }),
      );
    }
  }
  if (showMacd) {
    const axisIndex = indicatorPanes.indexOf('macd') + 1;
    indicatorSeries.push(
      {
        id: 'macd-histogram',
        name: 'MACD histogram',
        type: 'bar',
        xAxisIndex: axisIndex,
        yAxisIndex: axisIndex,
        data: getIndicatorData(indicatorPoints, 'histogram', candleInterval).map((point) => ({
          ...point,
          itemStyle: { color: point.value[1] >= 0 ? GREEN : RED, opacity: 0.65 },
        })),
        barMaxWidth: 24,
        barMinWidth: 1,
        clip: true,
        emphasis: { disabled: true },
        markLine: getMarkLine([
          ...verticalMarks,
          { yAxis: 0, lineStyle: { color: '#516459', width: 1, type: 'solid' } },
        ]),
      },
      getIndicatorLine({
        id: 'macd',
        name: 'MACD 12/26',
        points: indicatorPoints,
        key: 'macd',
        color: AVERAGE_COLOR,
        axisIndex,
        interval: candleInterval,
      }),
      getIndicatorLine({
        id: 'macd-signal',
        name: 'MACD signal 9',
        points: indicatorPoints,
        key: 'signal',
        color: SIGNAL_COLOR,
        axisIndex,
        interval: candleInterval,
      }),
    );
  }
  if (showRsi) {
    const axisIndex = indicatorPanes.indexOf('rsi') + 1;
    indicatorSeries.push({
      ...getIndicatorLine({
        id: 'rsi',
        name: 'RSI 14',
        points: indicatorPoints,
        key: 'rsi',
        color: RSI_COLOR,
        axisIndex,
        interval: candleInterval,
      }),
      markLine: getMarkLine([
        ...verticalMarks,
        ...[30, 70].map((value) => ({
          yAxis: value,
          lineStyle: { color: '#817297', type: 'dashed', width: 1 },
        })),
      ]),
    });
  }
  const annotationSeries = chartAnnotations
    .filter(
      (annotation) =>
        annotation?.type === 'trend' &&
        hasPricePoint(annotation.start) &&
        hasPricePoint(annotation.end),
    )
    .map((annotation, index) => ({
      id: `annotation-${annotation.id ?? index}`,
      name: annotation.label || 'Trend line',
      type: 'line',
      xAxisIndex: 0,
      yAxisIndex: 0,
      data: [annotation.start, annotation.end].map((point) => [point.time, point.price]),
      showSymbol: false,
      smooth: false,
      clip: true,
      silent: true,
      tooltip: { show: false, trigger: 'none' },
      lineStyle: { color: annotation.color || AVERAGE_COLOR, width: 1.5 },
      emphasis: { disabled: true },
    }));
  return {
    hasTarget,
    visibleEngineIds: new Set(engine.annotations.map((row) => row.id)),
    availableEngineIds: engine.availableIds,
    visibleRange,
    isZoomed,
    axisEndTime,
    indicatorPanels,
    inspectionIndexes:
      view === 'candles' ? candles.map((_, index) => index) : lineData.inspectionIndexes,
    option: {
      animation: false,
      backgroundColor: 'transparent',
      grid,
      dataZoom: [
        {
          id: 'time-zoom',
          type: 'inside',
          xAxisIndex: axisIndexes,
          filterMode: 'none',
          rangeMode: ['value', 'value'],
          startValue: visibleRange.startTime,
          endValue: visibleRange.endTime,
          minValueSpan: Math.min(MINUTE, axisEndTime - startTime),
          disabled: isDrawing,
          zoomOnMouseWheel: !isDrawing,
          moveOnMouseMove: !isDrawing,
          moveOnMouseWheel: false,
          preventDefaultMouseMove: true,
          throttle: 80,
        },
      ],
      axisPointer: {
        // The docked readout displays the values inspected by the crosshair.
        triggerTooltip: false,
        triggerOn: 'mousemove|click',
        link: [{ xAxisIndex: 'all' }],
        label: { backgroundColor: '#2d4036', color: '#e3eee6', fontSize: 10 },
        lineStyle: { color: AXIS_COLOR, type: 'dashed', width: 1 },
      },
      xAxis,
      yAxis,
      series: [
        observedSeries,
        ...indicatorSeries,
        ...annotationSeries,
        ...getEngineAnnotationSeries(engine.annotations, panes, selectedEngineId, isDrawing),
      ],
    },
  };
}
