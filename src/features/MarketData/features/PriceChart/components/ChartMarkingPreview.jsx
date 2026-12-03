import { formatChartOverlayInterval } from '../utils/chartOverlaySelection.utils';
import { getChartMarkingColor } from '../utils/engineAnnotationSeries.utils';
import { getAnnotationValue } from './ChartAnnotationDetails';

const ChartMarkingPreview = ({
  row,
  anchor,
  isPinned,
  onClose,
  onEnter,
  onLeave,
  onShowDetails,
  previewRef,
}) => {
  const nearBottom = (anchor?.y ?? 0) > 0.5;
  const position = nearBottom ? 'bottom' : 'top';
  const offset = nearBottom ? 1 - anchor.y : (anchor?.y ?? 0);
  const metadata = [
    row.basis === 'projected' ? 'Projected' : 'Observed',
    row.intervalSeconds && formatChartOverlayInterval(row.intervalSeconds),
    getAnnotationValue(row.geometry.points.at(-1)),
  ].filter(Boolean);

  return (
    <aside
      ref={previewRef}
      className="chart-marking-preview"
      aria-label="Chart marking preview"
      style={{
        '--mark-color': getChartMarkingColor(row),
        '--mark-x': (anchor?.x ?? 0) * 100 + '%',
        [position]: `calc(${offset * 100}% + var(--preview-gap))`,
      }}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
    >
      <div className="chart-preview-heading">
        <strong>{row.label}</strong>
        {isPinned && (
          <button type="button" aria-label="Dismiss marking preview" onClick={onClose}>
            <span aria-hidden="true">×</span>
          </button>
        )}
      </div>
      <div className="chart-preview-meta">{metadata.join(' · ')}</div>
      <p>{row.explanation}</p>
      {isPinned && (
        <button
          type="button"
          className="chart-preview-details"
          aria-haspopup="dialog"
          onClick={onShowDetails}
        >
          Marking details
        </button>
      )}
    </aside>
  );
};

export default ChartMarkingPreview;
