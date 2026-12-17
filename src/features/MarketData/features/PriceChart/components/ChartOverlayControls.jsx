import { useEffect, useId, useMemo, useState } from 'react';
import { Modal } from 'react-bootstrap';
import SearchableSelect from '@/components/SearchableSelect';
import { formatDateTime } from '@/utils/format.utils';
import {
  chartOverlayGroups,
  contextualOverlayLabels,
  defaultOverlayPreferences,
  formatChartOverlayInterval,
  isChartOverlayEnabled,
} from '../utils/chartOverlaySelection.utils';
import ChartAnnotationDetails, { getAnnotationCaption } from './ChartAnnotationDetails';
import '../assets/chartOverlays.scss';

const emptyRows = [];
const detailOptions = [
  { value: 'focused', label: 'Focused' },
  { value: 'all', label: 'Detailed' },
];

export default function ChartOverlayControls({
  reviewing = false,
  preferences = defaultOverlayPreferences,
  onPreferencesChange,
  visibleRows = emptyRows,
  availableRows = visibleRows,
  selectedId,
  onSelect,
  dialog,
  onDialogChange,
  intervals = emptyRows,
  marketRows = emptyRows,
  roundRows = emptyRows,
  emptyMessage = '',
}) {
  const dialogHeading = useId();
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
  const markingOptions = useMemo(() => {
    const options = availableRows.map((row) => ({
      value: row.id,
      label: getAnnotationCaption(row),
    }));
    if (held)
      options.unshift({
        value: held.row.id,
        label: 'Previous issue · ' + getAnnotationCaption(held.row),
      });
    return options;
  }, [availableRows, held]);
  const timeframe = Number(preferences.timeframe) || preferences.timeframe;
  const timeframeOptions = [
    { value: 'auto', label: 'Prefer chart timeframe' },
    { value: 'all', label: 'All timeframes' },
    ...intervals.map((seconds) => ({ value: seconds, label: formatChartOverlayInterval(seconds) })),
  ];
  if (Number.isFinite(timeframe) && !intervals.includes(timeframe)) {
    timeframeOptions.push({
      value: timeframe,
      label: formatChartOverlayInterval(timeframe) + ' · no evidence',
    });
  }
  useEffect(() => {
    if (dialog === 'details' && !inspected) onDialogChange(null);
  }, [dialog, inspected, onDialogChange]);
  const update = (key, value) => {
    const next = { ...preferences, [key]: value };
    if (inspected && !isChartOverlayEnabled(inspected, next)) onSelect(null);
    onPreferencesChange(next);
  };
  const groups = reviewing
    ? chartOverlayGroups.filter(([key]) => !['regime', 'supertrend'].includes(key))
    : chartOverlayGroups;
  const contextual = !reviewing && marketRows.some((row) => row.family === 'contextual');
  const enabled =
    groups.some(([key]) => preferences[key]) ||
    (contextual && Object.keys(contextualOverlayLabels).some((key) => preferences[key]));
  const emptyText = enabled
    ? marketRows.length || roundRows.length
      ? 'No markings match this timeframe and the enabled overlays.'
      : emptyMessage || 'Waiting for recorded chart evidence for this price source.'
    : 'Enable an overlay to show chart markings.';

  const checkbox = ([key, label]) => (
    <label key={key}>
      <input
        type="checkbox"
        checked={Boolean(preferences[key])}
        onChange={(event) => update(key, event.target.checked)}
      />
      {label}
    </label>
  );
  return (
    <section className="chart-overlays" aria-label="Chart markings">
      <div className="chart-overlays-bar">
        <strong>
          {visibleRows.length !== availableRows.length && `${visibleRows.length} of `}
          {availableRows.length} chart {availableRows.length === 1 ? 'marking' : 'markings'}
        </strong>
        <div className="chart-marking-detail-control">
          <label htmlFor={dialogHeading + '-detail'}>Marking detail</label>
          <SearchableSelect
            compact
            inputId={dialogHeading + '-detail'}
            className="chart-detail-select"
            options={detailOptions}
            value={detailOptions.find((option) => option.value === preferences.detail)}
            onChange={(option) => update('detail', option.value)}
          />
        </div>
        {(availableRows.length > 0 || held) && (
          <SearchableSelect
            compact
            isClearable
            inputId={dialogHeading + '-marking'}
            className="chart-marking-picker"
            aria-label="Inspect a chart marking"
            placeholder="Inspect a marking…"
            options={markingOptions}
            value={markingOptions.find((option) => option.value === inspected?.id) ?? null}
            onChange={(option) => onSelect(option?.value ?? null)}
          />
        )}
        {(availableRows.length > 0 || held) && (
          <button
            type="button"
            aria-label="Marking details"
            aria-haspopup="dialog"
            disabled={!inspected}
            onClick={() => onDialogChange('details')}
          >
            Details
          </button>
        )}
        <button type="button" aria-haspopup="dialog" onClick={() => onDialogChange('settings')}>
          Overlay settings
        </button>
      </div>
      {!visibleRows.length && <p className="chart-overlays-empty">{emptyText}</p>}
      {(dialog === 'settings' || (dialog === 'details' && inspected)) && (
        <Modal
          show
          onHide={() => onDialogChange(null)}
          centered
          scrollable
          size={dialog === 'details' ? 'lg' : undefined}
          className="tracker-modal chart-marking-dialog"
          aria-labelledby={dialogHeading}
        >
          <Modal.Header
            closeButton
            closeLabel={dialog === 'settings' ? 'Close overlay settings' : 'Close marking details'}
          >
            <Modal.Title as="h3" id={dialogHeading} className="h5">
              {dialog === 'settings' ? 'Overlay settings' : inspected.label}
            </Modal.Title>
          </Modal.Header>
          <Modal.Body>
            {dialog === 'settings' ? (
              <>
                <div className="chart-overlays-timeframe">
                  <label htmlFor={dialogHeading + '-timeframe'}>Evidence timeframe</label>
                  <SearchableSelect
                    inputId={dialogHeading + '-timeframe'}
                    className="chart-timeframe-select"
                    options={timeframeOptions}
                    value={timeframeOptions.find((option) => option.value === timeframe)}
                    onChange={(option) => update('timeframe', option.value)}
                  />
                </div>
                <fieldset>
                  <legend className="visually-hidden">Visible overlays</legend>
                  {groups.map(checkbox)}
                </fieldset>
                {!reviewing && (
                  <>
                    <h4 className="h6 mt-3">Opening context · experimental</h4>
                    <p className="small mb-2">
                      {contextual
                        ? 'Only signals recorded for the selected round appear. Dashed scenarios show possible objectives.'
                        : 'No contextual chart evidence available for the selected round.'}
                    </p>
                    {contextual && (
                      <fieldset>
                        <legend className="visually-hidden">Opening context</legend>
                        {Object.entries(contextualOverlayLabels).map(checkbox)}
                      </fieldset>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                {held && (
                  <p>
                    Inspecting a previous forecast issued {formatDateTime(held.row.detectedAt)}.
                  </p>
                )}
                <ChartAnnotationDetails row={inspected} relatedRows={held?.related ?? related} />
              </>
            )}
          </Modal.Body>
        </Modal>
      )}
    </section>
  );
}
