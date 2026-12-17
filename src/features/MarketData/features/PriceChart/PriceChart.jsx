'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button, ButtonGroup, Modal } from 'react-bootstrap';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import * as echarts from 'echarts/core';
import { BarChart, CandlestickChart, CustomChart, LineChart } from 'echarts/charts';
import {
  AxisPointerComponent,
  DataZoomInsideComponent,
  GridComponent,
  MarkAreaComponent,
  MarkLineComponent,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { formatDateTime, formatPrice } from '@/utils/format.utils';
import { getCandleDescription, getPriceChartOption } from './utils/priceChart.utils';
import { aggregateChartCandles, getChartIndicators } from './utils/chartIndicators.utils';
import useChartDrawings from './hooks/useChartDrawings';
import useChartDrawingInteraction from './hooks/useChartDrawingInteraction';
import useChartMarkingInspection from './hooks/useChartMarkingInspection';
import ChartDrawingControls from './components/ChartDrawingControls';
import ChartReadout from './components/ChartReadout';
import ChartIndicatorPanels from './components/ChartIndicatorPanels';
import ChartToolbar from './components/ChartToolbar';
import ChartOverlayControls from './components/ChartOverlayControls';
import ChartMarkingPreview from './components/ChartMarkingPreview';
import {
  defaultOverlayPreferences,
  getChartOverlayIntervals,
  getVisibleChartOverlays,
} from './utils/chartOverlaySelection.utils';
import './assets/priceChart.scss';

echarts.use([
  AxisPointerComponent,
  DataZoomInsideComponent,
  LineChart,
  CandlestickChart,
  CustomChart,
  BarChart,
  GridComponent,
  MarkAreaComponent,
  MarkLineComponent,
  SVGRenderer,
]);
const MINUTE = 60_000;
const CHART_OPTIONS = Object.freeze({ renderer: 'svg' });
const chartRendererStyle = { height: '100%', width: '100%' };
const REPLACED_CHART_OPTIONS = ['series', 'grid', 'xAxis', 'yAxis'];
const EMPTY_READINGS = [];
const HISTORY_MINUTES = [15, 30, 60, 120, 180, 240];

const nearestObservationIndex = (points, time, maximumDistance) => {
  let best = -1;
  let distance = maximumDistance;
  points.forEach((point, index) => {
    const nextDistance = Math.abs(point.time - time);
    if (nextDistance <= distance) {
      best = index;
      distance = nextDistance;
    }
  });
  return best;
};

const ChartViewport = ({
  chartData,
  target,
  now = 0,
  deadline,
  reviewing = false,
  marketRows = EMPTY_READINGS,
  roundRows = EMPTY_READINGS,
  roundAsOf,
  emptyMessage,
  contextControls,
  preferences,
  setPreferences,
  isExpanded,
  setIsExpanded,
  historyWindow,
  onHistoryWindowChange,
  viewport,
  onViewportChange,
  isToolsOpen,
  setIsToolsOpen,
}) => {
  const [localWindow, setLocalWindow] = useState(reviewing ? 30 : 60);
  const windowMinutes = historyWindow ?? localWindow;
  const setWindowMinutes = onHistoryWindowChange ?? setLocalWindow;
  const { view = 'candles', candleMinutes = 1, zoomRange = null } = viewport;
  const setZoomRange = useCallback(
    (zoomRange) => onViewportChange({ zoomRange }),
    [onViewportChange],
  );
  const [enabledIndicators, setEnabledIndicators] = useState({ macd: true, rsi: true, ema: false });
  const [inspectedTime, setInspectedTime] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [activeTool, setActiveTool] = useState('select');
  const {
    selectedId,
    preview,
    previewRef,
    selectMarking,
    markingEvents,
    keepPreview,
    leavePreview,
  } = useChartMarkingInspection(activeTool !== 'select');
  const [markingDialog, setMarkingDialog] = useState(null);
  const [chart, setChart] = useState(null);
  const [chartHeight, setChartHeight] = useState(240);
  const chartRef = useRef(null);
  const expandButtonRef = useRef(null);
  const wasExpanded = useRef(false);
  const canvasRef = useRef(null);
  const chartId = useId();
  const drawingState = useChartDrawings();
  const { draftDrawing, isChoosingEnd } = useChartDrawingInteraction({
    chart,
    activeTool,
    onToolChange: setActiveTool,
    addDrawing: drawingState.addDrawing,
  });
  const endTime = Number.isFinite(now) ? now : 0;
  const startTime = endTime - windowMinutes * MINUTE;
  const allReadings = chartData?.readings || EMPTY_READINGS;
  const allCandles = chartData?.candles || EMPTY_READINGS;
  const aggregatedCandles = useMemo(
    () => aggregateChartCandles(allCandles, candleMinutes, endTime),
    [allCandles, candleMinutes, endTime],
  );
  // Warm up indicators on all loaded candles, not just the zoomed or selected display range.
  const indicators = useMemo(
    () => getChartIndicators(aggregatedCandles, { intervalMinutes: candleMinutes }),
    [aggregatedCandles, candleMinutes],
  );
  const readings = useMemo(
    () => allReadings.filter((reading) => reading.time >= startTime && reading.time <= endTime),
    [allReadings, startTime, endTime],
  );
  const candles = useMemo(
    () =>
      aggregatedCandles.filter(
        (candle) => candle.time >= startTime && (candle.firstSampleAt ?? candle.time) <= endTime,
      ),
    [aggregatedCandles, startTime, endTime],
  );
  const annotations = useMemo(
    () => (draftDrawing ? [...drawingState.drawings, draftDrawing] : drawingState.drawings),
    [drawingState.drawings, draftDrawing],
  );
  const intervals = useMemo(
    () => getChartOverlayIntervals(marketRows, roundRows),
    [marketRows, roundRows],
  );
  const engineAnnotations = useMemo(
    () =>
      getVisibleChartOverlays({
        marketRows,
        roundRows,
        preferences,
        startTime,
        endTime,
        asOf: reviewing ? roundAsOf : endTime,
        showRsi: enabledIndicators.rsi,
        showMacd: enabledIndicators.macd,
        candleMinutes,
        selectedId,
      }),
    [
      marketRows,
      roundRows,
      preferences,
      startTime,
      endTime,
      reviewing,
      roundAsOf,
      enabledIndicators,
      candleMinutes,
      selectedId,
    ],
  );
  const {
    option,
    axisEndTime,
    visibleEngineIds,
    availableEngineIds,
    hasTarget,
    inspectionIndexes,
    visibleRange,
    isZoomed,
    indicatorPanels = [],
  } = useMemo(
    () =>
      getPriceChartOption({
        readings,
        candles,
        source: 'coinbase',
        view,
        target,
        startTime,
        endTime,
        deadline,
        zoomRange,
        indicators,
        showMacd: enabledIndicators.macd,
        showRsi: enabledIndicators.rsi,
        showEma: enabledIndicators.ema,
        annotations,
        engineAnnotations,
        markingDetail: preferences.detail,
        selectedEngineId: selectedId,
        isDrawing: activeTool !== 'select',
        candleMinutes,
        comparisonTime: comparison?.time ?? null,
        chartHeight,
        currentReading: chartData?.current,
        currentPriceStatus: chartData?.status,
      }),
    [
      readings,
      candles,
      view,
      target,
      startTime,
      endTime,
      deadline,
      zoomRange,
      indicators,
      enabledIndicators,
      annotations,
      engineAnnotations,
      preferences.detail,
      selectedId,
      activeTool,
      candleMinutes,
      comparison,
      chartHeight,
      chartData?.current,
      chartData?.status,
    ],
  );
  const allObservations = view === 'candles' ? candles : readings;
  const visibleEngineRows = useMemo(
    () => engineAnnotations.filter((row) => visibleEngineIds.has(row.id)),
    [engineAnnotations, visibleEngineIds],
  );
  const availableEngineRows = useMemo(
    () => engineAnnotations.filter((row) => availableEngineIds.has(row.id)),
    [engineAnnotations, availableEngineIds],
  );
  const previewRow = preview && visibleEngineRows.find((row) => row.id === preview.id);
  const isPreviewOpen = Boolean(previewRow) && !isToolsOpen;
  const dismissPreview = useCallback(() => {
    selectMarking(null);
  }, [selectMarking]);
  useEffect(() => {
    if (!isPreviewOpen) return;
    const onEscape = (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (event.target.closest?.('[role="combobox"][aria-expanded="true"]')) return;
      // Dialogs are appended in stacking order. Touch selection can leave focus on the body.
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"], dialog[open]');
      const topDialog = dialogs[dialogs.length - 1];
      if (topDialog && !topDialog.contains(canvasRef.current)) return;
      event.stopPropagation();
      if (event.target.closest?.('.chart-marking-preview')) {
        canvasRef.current?.focus({ preventScroll: true });
      }
      dismissPreview();
    };
    document.addEventListener('keydown', onEscape, true);
    return () => document.removeEventListener('keydown', onEscape, true);
  }, [isPreviewOpen, dismissPreview]);
  const visibleIndexes = allObservations.reduce((indexes, point, index) => {
    if (point.time >= visibleRange.startTime && point.time <= visibleRange.endTime)
      indexes.push(index);
    return indexes;
  }, []);
  const observations = visibleIndexes.map((index) => allObservations[index]);
  const hasData = allObservations.length > 0;
  const hasPlot = hasData || engineAnnotations.length > 0;
  const inspectedIndex =
    inspectedTime === null
      ? observations.length - 1
      : nearestObservationIndex(
          observations,
          inspectedTime,
          view === 'candles' ? (candleMinutes * MINUTE) / 2 : MINUTE / 2,
        );
  const inspectedPoint = observations[inspectedIndex];
  const inspectedCandle =
    view === 'candles'
      ? inspectedPoint
      : aggregatedCandles.findLast(
          (candle) =>
            inspectedPoint &&
            candle.endTime <= inspectedPoint.time &&
            candle.endTime > inspectedPoint.time - candleMinutes * MINUTE,
        );
  const inspectedIndicators = indicators.points.find(
    (point) => point.time === inspectedCandle?.time,
  );
  const indicatorCloseTimeForPanel = inspectedCandle?.endTime;
  const pointDescription = !inspectedPoint
    ? ''
    : view === 'candles'
      ? getCandleDescription(inspectedPoint)
      : `${formatDateTime(inspectedPoint.time)} · ${formatPrice(inspectedPoint.price)} · Coinbase BTC/USD minute close`;
  const lastPoint = readings.at(-1);
  const isPriceRising = !lastPoint || lastPoint.price >= readings[0].price;
  const status = chartData?.status || 'unavailable';
  const description = reviewing
    ? 'Recorded round. Price history ends at the round close.'
    : `Coinbase BTC/USD spot prices. ${status === 'live' ? 'The price line shows the latest Coinbase quote.' : 'The price line shows the last observed price.'}${Number.isFinite(target) ? ' The Kalshi contract target is ' + formatPrice(target) + '.' : ''}`;

  useEffect(() => {
    if (wasExpanded.current && !isExpanded) expandButtonRef.current?.focus();
    wasExpanded.current = isExpanded;
  }, [isExpanded]);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      if (height > 0) setChartHeight(height);
      if (width > 0 && height > 0 && chart && !chart.isDisposed()) {
        chart.resize({ width, height });
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [chart, hasPlot, isExpanded]);

  const chartEvents = useMemo(
    () => ({
      ...markingEvents,
      datazoom: (_event, instance) => {
        const range = instance.getOption().dataZoom?.find((item) => item.id === 'time-zoom');
        if (
          !Number.isFinite(range?.startValue) ||
          !Number.isFinite(range?.endValue) ||
          range.endValue <= range.startValue
        )
          return;
        setZoomRange(
          range.start <= 0 && range.end >= 100
            ? null
            : { startTime: range.startValue, endTime: range.endValue },
        );
      },
      updateAxisPointer: (event) => {
        const axis = event.axesInfo?.find((item) => item.axisDim === 'x');
        if (Number.isFinite(axis?.value)) setInspectedTime(axis.value);
      },
    }),
    [markingEvents, setZoomRange],
  );

  const showHistoricalPoint = (index) => {
    chartRef.current?.getEchartsInstance()?.dispatchAction({
      type: 'updateAxisPointer',
      seriesIndex: 0,
      dataIndex: inspectionIndexes[visibleIndexes[index]],
    });
  };
  const changeZoom = (scale, shift = 0) => {
    const span = visibleRange.endTime - visibleRange.startTime;
    if (span * scale >= axisEndTime - startTime) {
      setZoomRange(null);
      return;
    }
    const center = (visibleRange.startTime + visibleRange.endTime) / 2 + span * shift;
    setZoomRange({ startTime: center - (span * scale) / 2, endTime: center + (span * scale) / 2 });
  };
  const changeView = (next) => {
    onViewportChange({ view: next });
    setInspectedTime(null);
    setComparison(null);
  };
  const changeInterval = (minutes) => {
    onViewportChange({ candleMinutes: minutes });
    setInspectedTime(null);
    setComparison(null);
  };
  const changeHistory = (minutes) => {
    setWindowMinutes(minutes);
    setZoomRange(null);
    setInspectedTime(null);
  };
  const onChartReady = useCallback((instance) => setChart(instance), []);
  const closeExpanded = () => {
    setActiveTool('select');
    setIsExpanded(false);
    setChart(null);
  };
  const handleKeyDown = (event) => {
    if (event.key === 'Escape' && activeTool !== 'select' && !markingDialog) {
      event.stopPropagation();
      setActiveTool('select');
    }
  };

  const drawingProps = {
    sourceLabel: 'Coinbase BTC/USD',
    drawings: drawingState.drawings,
    onAdd: drawingState.addDrawing,
    onUpdate: drawingState.updateDrawing,
    onRemove: drawingState.removeDrawing,
    onUndo: drawingState.undoLast,
    onClear: drawingState.clearDrawings,
    canUndo: drawingState.canUndo,
    activeTool,
    onToolChange: (tool) => {
      setActiveTool(tool);
      if (tool !== 'select') setIsToolsOpen(false);
    },
    defaultPrice: inspectedPoint?.close ?? inspectedPoint?.price ?? lastPoint?.price ?? target,
    defaultTime: inspectedPoint?.time ?? endTime,
    disabled: !drawingState.isRestored,
  };
  const zoomControls = (
    <ButtonGroup size="sm" aria-label="Chart zoom and pan">
      <Button
        variant="chart"
        aria-label="Pan earlier"
        title="Pan earlier"
        disabled={activeTool !== 'select' || !isZoomed || visibleRange.startTime <= startTime}
        onClick={() => changeZoom(1, -0.5)}
      >
        ←
      </Button>
      <Button
        variant="chart"
        aria-label="Zoom out"
        title="Zoom out"
        disabled={activeTool !== 'select' || !isZoomed}
        onClick={() => changeZoom(2)}
      >
        −
      </Button>
      <Button
        variant="chart"
        aria-label="Zoom in"
        title="Zoom in"
        disabled={
          activeTool !== 'select' || visibleRange.endTime - visibleRange.startTime <= MINUTE
        }
        onClick={() => changeZoom(0.5)}
      >
        +
      </Button>
      <Button
        variant="chart"
        aria-label="Pan later"
        title="Pan later"
        disabled={activeTool !== 'select' || !isZoomed || visibleRange.endTime >= axisEndTime}
        onClick={() => changeZoom(1, 0.5)}
      >
        →
      </Button>
      <Button
        variant="chart"
        aria-label="Reset zoom"
        disabled={activeTool !== 'select' || !isZoomed}
        onClick={() => {
          setZoomRange(null);
          setInspectedTime(null);
        }}
      >
        Reset
      </Button>
    </ButtonGroup>
  );

  const toolsContent = (
    <>
      <h3 className="h6">Display and indicators</h3>
      <ChartToolbar
        view={view}
        onViewChange={changeView}
        candleMinutes={candleMinutes}
        onCandleMinutesChange={changeInterval}
        windowMinutes={windowMinutes}
        historyMinutes={HISTORY_MINUTES}
        onWindowMinutesChange={changeHistory}
        showMacd={enabledIndicators.macd}
        showRsi={enabledIndicators.rsi}
        showEma={enabledIndicators.ema}
        onToggleIndicator={(name) =>
          setEnabledIndicators((current) => ({ ...current, [name]: !current[name] }))
        }
      />
      <div className="chart-tools-content">
        <ChartDrawingControls mode="tools" {...drawingProps} />
      </div>

      <h3 className="h6 mt-4">Candle comparison</h3>
      <p className="small text-secondary mb-2">
        Pin the inspected price, then inspect another candle to see the dollar and percentage
        change.
      </p>
      <Button
        size="sm"
        variant="chart"
        disabled={!inspectedPoint}
        aria-pressed={Boolean(comparison)}
        onClick={() => {
          setComparison(comparison ? null : { ...inspectedPoint });
          setIsToolsOpen(false);
        }}
      >
        {comparison ? 'Clear comparison' : 'Pin comparison'}
      </Button>
    </>
  );

  const content = (
    <>
      <div className="chart-header d-flex justify-content-between align-items-center gap-2 mb-1">
        <div className="d-flex flex-wrap align-items-baseline gap-2">
          <h2 id={`${chartId}-heading`} className="section-title mb-0">
            Coinbase BTC/USD
          </h2>
          <span
            className={`chart-source ${status === 'live' ? 'text-secondary' : 'text-warning'}`}
            title={chartData?.reason || undefined}
          >
            {view === 'candles' ? `${candleMinutes}m candles` : 'Minute closes'} ·{' '}
            {reviewing
              ? 'Recorded round'
              : status === 'live'
                ? 'Live quote'
                : status === 'stale'
                  ? chartData?.observationKind === 'candle'
                    ? 'Last completed minute'
                    : 'Delayed'
                  : 'Unavailable'}
          </span>
        </div>
        <div className="d-flex align-items-center gap-1">
          <ChartDrawingControls mode="manager" {...drawingProps} />
          <Button
            variant="chart"
            size="sm"
            aria-label="Chart tools"
            aria-haspopup="dialog"
            aria-expanded={isToolsOpen}
            onClick={() => setIsToolsOpen(true)}
          >
            Tools
          </Button>
          <Button
            variant="chart"
            size="sm"
            aria-label={isExpanded ? 'Restore chart' : 'Expand chart'}
            ref={expandButtonRef}
            title={isExpanded ? 'Restore chart' : 'Expand chart'}
            onClick={() => {
              setActiveTool('select');
              setChart(null);
              setIsExpanded((value) => !value);
            }}
          >
            {isExpanded ? 'Restore' : 'Expand'}
          </Button>
        </div>
      </div>
      {contextControls}
      {activeTool !== 'select' && (
        <p className="chart-tool-notice mb-0" role="status">
          {activeTool === 'trend'
            ? isChoosingEnd
              ? 'Click the ending point.'
              : 'Click two points for a trend line.'
            : activeTool === 'horizontal'
              ? 'Click the price chart to place a horizontal line.'
              : 'Click the price chart to place a vertical line.'}{' '}
          <Button size="sm" variant="chart" onClick={() => setActiveTool('select')}>
            Cancel drawing
          </Button>
        </p>
      )}
      {drawingState.warning && (
        <p className="small text-warning mb-0" role="alert">
          {drawingState.warning}
        </p>
      )}
      {hasPlot ? (
        <figure className="m-0">
          {!hasData && (
            <p className="small text-secondary mb-1">
              Price observations are unavailable for this window. The chart shows the recorded
              markings.
            </p>
          )}
          {hasData && (
            <ChartReadout
              point={inspectedPoint}
              view={view}
              indicators={inspectedIndicators}
              indicatorCloseTime={view === 'line' ? inspectedCandle?.endTime : null}
              comparison={comparison}
              showMacd={enabledIndicators.macd}
              showRsi={enabledIndicators.rsi}
              showEma={enabledIndicators.ema}
            />
          )}
          <div
            className={`price-chart-frame position-relative ${activeTool !== 'select' ? 'drawing-active' : ''}`}
            onPointerLeave={leavePreview}
          >
            <ChartIndicatorPanels
              panels={indicatorPanels}
              indicators={inspectedIndicators}
              indicatorCloseTime={indicatorCloseTimeForPanel}
            />
            <div
              ref={canvasRef}
              role="img"
              tabIndex={0}
              aria-describedby={`${chartId}-instructions`}
              aria-label={`Bitcoin Coinbase BTC/USD ${view === 'candles' ? 'candles' : 'price'} over the last ${windowMinutes} minutes. Visible range ${formatDateTime(visibleRange.startTime)} to ${formatDateTime(visibleRange.endTime)}. ${description}`}
              className="price-chart-canvas"
            >
              <ReactEChartsCore
                ref={chartRef}
                echarts={echarts}
                option={option}
                opts={CHART_OPTIONS}
                className="price-chart-renderer"
                style={chartRendererStyle}
                replaceMerge={REPLACED_CHART_OPTIONS}
                onEvents={chartEvents}
                onChartReady={onChartReady}
              />
            </div>
            {isPreviewOpen && (
              <ChartMarkingPreview
                previewRef={previewRef}
                row={previewRow}
                anchor={preview.anchor}
                isPinned={previewRow.id === selectedId}
                onEnter={keepPreview}
                onLeave={leavePreview}
                onShowDetails={() => setMarkingDialog('details')}
                onClose={() => {
                  dismissPreview();
                  canvasRef.current?.focus({ preventScroll: true });
                }}
              />
            )}
          </div>
          {observations.length > 0 ? (
            <div className="chart-inspection d-flex align-items-center justify-content-between gap-2">
              <input
                type="range"
                min="0"
                max={observations.length - 1}
                step="1"
                value={Math.max(0, inspectedIndex)}
                aria-label={
                  view === 'candles'
                    ? 'Inspect Coinbase BTC/USD candles'
                    : 'Inspect historical Coinbase closes'
                }
                aria-valuetext={pointDescription}
                aria-describedby={`${chartId}-instructions`}
                className="form-range mb-0"
                onFocus={() => showHistoricalPoint(Math.max(0, inspectedIndex))}
                onChange={(event) => {
                  const index = Number(event.target.value);
                  setInspectedTime(observations[index].time);
                  showHistoricalPoint(index);
                }}
                onBlur={() =>
                  chartRef.current?.getEchartsInstance()?.dispatchAction({
                    type: 'updateAxisPointer',
                    currTrigger: 'leave',
                  })
                }
              />

              {zoomControls}
            </div>
          ) : (
            <div className="chart-inspection d-flex flex-wrap align-items-center justify-content-between gap-2">
              <span>No observed readings in this zoomed section.</span>
              {zoomControls}
            </div>
          )}
          <figcaption className="chart-legend d-flex flex-wrap align-items-center gap-3 small text-secondary">
            <span>
              <i className="legend-line" /> Coinbase BTC/USD spot
              {view === 'candles' ? ' · dim candles are partial' : ''}
            </span>
            {hasTarget && (
              <span>
                <i className="legend-line target" /> Kalshi target
                {formatPrice(target)}
              </span>
            )}
            {visibleEngineRows.some((row) => row.basis === 'projected') && (
              <span>
                <i className="legend-line projected" /> Projected price
              </span>
            )}
            {visibleEngineRows.some((row) => row.kind === 'regime-transition') && (
              <span>
                <i aria-hidden="true" className="legend-regime" /> Regime change
              </span>
            )}
            {visibleEngineRows.some((row) => row.kind === 'supertrend-level') && (
              <span>Supertrend (300, 2) · 1m</span>
            )}
            {visibleEngineRows.some((row) => row.family === 'contextual') && (
              <span>Selected round · experimental opening context</span>
            )}
            {visibleEngineRows.length > 0 && <span>Hover or tap a marking for details.</span>}
          </figcaption>
          <span id={`${chartId}-instructions`} className="visually-hidden">
            Hover or tap the chart to inspect values in the fixed readout above. Use this slider's
            arrow keys to compare each{' '}
            {view === 'candles'
              ? 'candle and its observed minute coverage'
              : 'Coinbase minute close'}
            . Pin one observation to compare it with another. Scroll or pinch to zoom, drag to pan.
            Drawing tools place horizontal and vertical lines with one click, or a trend line with
            two clicks. Tools contains drawing placement, indicators, and comparison controls.
            Drawings lists saved lines with exact editing, individual deletion, and Clear all
            drawings. Use the Inspect a marking selector below the plot to read the explanation for
            an analysis marking. Zoom and pan controls are directly below the plot. Indicators use
            complete observed candles. Gaps and warmup periods are left blank.
          </span>
        </figure>
      ) : (
        <>
          <div className="chart-empty d-flex align-items-center justify-content-center text-secondary">
            {reviewing
              ? 'No price observations are available for this round.'
              : 'Waiting for Coinbase BTC/USD candles…'}
          </div>
          <div className="chart-inspection d-flex justify-content-end">{zoomControls}</div>
        </>
      )}
      <ChartOverlayControls
        reviewing={reviewing}
        preferences={preferences}
        onPreferencesChange={setPreferences}
        visibleRows={visibleEngineRows}
        availableRows={availableEngineRows}
        selectedId={selectedId}
        onSelect={selectMarking}
        dialog={markingDialog}
        onDialogChange={setMarkingDialog}
        intervals={intervals}
        emptyMessage={emptyMessage}
        marketRows={marketRows}
        roundRows={roundRows}
      />
    </>
  );
  const chartSize = { '--chart-pane-count': indicatorPanels.length };
  return (
    <section
      className={`market-chart trading-chart coinbase-price-chart ${isPriceRising ? 'trend-up' : 'trend-down'}`}
      style={chartSize}
      aria-labelledby={`${chartId}-heading`}
      onKeyDown={handleKeyDown}
    >
      {isExpanded ? (
        <>
          <div className="chart-expanded-placeholder text-secondary">Chart is expanded.</div>
          <Modal
            show
            fullscreen
            onHide={closeExpanded}
            className="tracker-modal chart-focus-modal"
            aria-labelledby={`${chartId}-heading`}
          >
            <Modal.Body className="bitcoin-tracker p-3" onKeyDown={handleKeyDown}>
              <div
                className={`market-chart trading-chart expanded-chart coinbase-price-chart ${isPriceRising ? 'trend-up' : 'trend-down'}`}
                style={chartSize}
              >
                {content}
              </div>
            </Modal.Body>
          </Modal>
        </>
      ) : (
        content
      )}
      {isToolsOpen && (
        <Modal
          show
          onHide={() => setIsToolsOpen(false)}
          centered
          scrollable
          size="lg"
          className="tracker-modal chart-tools-modal"
          aria-labelledby={chartId + '-tools-heading'}
        >
          <Modal.Header closeButton>
            <Modal.Title id={chartId + '-tools-heading'} className="h5">
              Chart tools
            </Modal.Title>
          </Modal.Header>
          <Modal.Body>{toolsContent}</Modal.Body>
          <Modal.Footer>
            <Button variant="secondary" size="sm" onClick={() => setIsToolsOpen(false)}>
              Done
            </Button>
          </Modal.Footer>
        </Modal>
      )}
    </section>
  );
};

export default function PriceChart(props) {
  const [preferences, setPreferences] = useState(defaultOverlayPreferences);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [localViewport, setLocalViewport] = useState({});
  const updateLocal = useCallback(
    (change) => setLocalViewport((previous) => ({ ...previous, ...change })),
    [],
  );
  const context = props.reviewing ? props.now : 'live';
  return (
    <ChartViewport
      key={context}
      {...props}
      viewport={props.viewport ?? localViewport}
      onViewportChange={props.onViewportChange ?? updateLocal}
      isToolsOpen={isToolsOpen}
      setIsToolsOpen={setIsToolsOpen}
      preferences={preferences}
      setPreferences={setPreferences}
      isExpanded={isExpanded}
      setIsExpanded={setIsExpanded}
    />
  );
}
