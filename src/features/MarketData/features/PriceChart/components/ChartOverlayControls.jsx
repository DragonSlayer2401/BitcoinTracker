import { useEffect, useMemo, useRef, useState } from 'react';
import { formatDateTime } from '@/utils/format.utils';
import {
  chartOverlayGroups,
  defaultOverlayPreferences,
  formatChartOverlayInterval,
  isChartOverlayEnabled,
} from '../utils/chartOverlaySelection.utils';
import ChartAnnotationDetails, { getAnnotationCaption } from './ChartAnnotationDetails';
import '../assets/chartOverlays.scss';

const emptyRows = [];

export default function ChartOverlayControls({
  preferences = defaultOverlayPreferences,
  onPreferencesChange,
  visibleRows = emptyRows,
  selectedId,
  onSelect,
  intervals = emptyRows,
  marketRows = emptyRows,
  roundRows = emptyRows,
  emptyMessage = '',
}) {
  const inspector = useRef(null);
  const [previousIssue, setPreviousIssue] = useState(null);
  const selected = visibleRows.find((row) => row.id === selectedId);
  const related = useMemo(() => {
    if (!selected?.groupId) return emptyRows;
    const rows = selected.family === 'round' ? roundRows : marketRows;
    return (rows.length ? rows : visibleRows).filter(
      (row) => row.groupId === selected.groupId && row.entityId === selected.entityId,
    );
  }, [selected, roundRows, marketRows, visibleRows]);
  useEffect(() => {
    if (selected?.family === 'forecast' && selected.basis === 'projected') {
      setPreviousIssue({ row: selected, related });
    } else if (selected || !selectedId) {
      setPreviousIssue(null);
    }
  }, [selected, selectedId, related]);
  const held =
    !selected &&
    previousIssue?.row.id === selectedId &&
    previousIssue &&
    !marketRows.some((row) => row.id === selectedId) &&
    isChartOverlayEnabled(previousIssue.row, preferences)
      ? previousIssue
      : null;
  const inspected = selected ?? held?.row;
  const update = (key, value) => {
    const next = { ...preferences, [key]: value };
    if (inspected && !isChartOverlayEnabled(inspected, next)) onSelect(null);
    onPreferencesChange(next);
  };
  const enabled = chartOverlayGroups.some(([key]) => preferences[key]);
  const emptyText = enabled
    ? marketRows.length || roundRows.length
      ? 'No markings match this timeframe and the enabled overlays.'
      : emptyMessage || 'Waiting for recorded chart evidence for this price source.'
    : 'Enable an overlay to show chart markings.';

  return (
    <section className="chart-overlays" aria-label="Chart markings">
      <div className="chart-overlays-bar">
        <strong>
          {visibleRows.length} chart {visibleRows.length === 1 ? 'marking' : 'markings'}
        </strong>
        {(visibleRows.length > 0 || held) && (
          <select
            ref={inspector}
            aria-label="Inspect a chart marking"
            value={inspected?.id ?? ''}
            onChange={(event) => onSelect(event.target.value || null)}
          >
            <option value="">Inspect a marking…</option>
            {held && (
              <option value={held.row.id}>Previous issue · {getAnnotationCaption(held.row)}</option>
            )}
            {visibleRows.map((row) => (
              <option key={row.id} value={row.id}>
                {getAnnotationCaption(row)}
              </option>
            ))}
          </select>
        )}
      </div>
      {!visibleRows.length && <p className="chart-overlays-empty">{emptyText}</p>}
      <details className="chart-overlays-settings">
        <summary>Overlay settings</summary>
        <label className="chart-overlays-timeframe">
          Evidence timeframe
          <select
            value={preferences.timeframe}
            onChange={(event) => update('timeframe', event.target.value)}
          >
            <option value="auto">Prefer chart timeframe</option>
            <option value="all">All timeframes</option>
            {intervals.map((seconds) => (
              <option key={seconds} value={seconds}>
                {formatChartOverlayInterval(seconds)}
              </option>
            ))}
            {Number(preferences.timeframe) > 0 &&
              !intervals.includes(Number(preferences.timeframe)) && (
                <option value={preferences.timeframe}>
                  {formatChartOverlayInterval(Number(preferences.timeframe))} · no evidence
                </option>
              )}
          </select>
        </label>
        <fieldset>
          <legend className="visually-hidden">Visible overlays</legend>
          {chartOverlayGroups.map(([key, label]) => (
            <label key={key}>
              <input
                type="checkbox"
                checked={preferences[key]}
                onChange={(event) => update(key, event.target.checked)}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </details>
      {held && <p>Inspecting a previous forecast issued {formatDateTime(held.row.detectedAt)}.</p>}
      {inspected && (
        <ChartAnnotationDetails
          row={inspected}
          relatedRows={held?.related ?? related}
          onClose={() => {
            onSelect(null);
            inspector.current?.focus();
          }}
        />
      )}
    </section>
  );
}
