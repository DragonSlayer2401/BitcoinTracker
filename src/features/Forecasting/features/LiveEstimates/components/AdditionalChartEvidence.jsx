import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { outlookLabel } from '../../../utils/outlookDisplay.utils';

const measurementGroups = [
  ['levels', ['Nearest support', 'Nearest resistance']],
  ['momentum', ['RSI', 'MACD histogram']],
  ['levels', ['Chart objective', 'Invalidation level']],
  ['structure', ['Market structure', 'Chart hypothesis', 'Chart confirmation']],
  ['momentum', ['RSI change', 'MACD histogram change']],
];
const readingOrder = { levels: 1, momentum: 2, structure: 3 };

const additionalRows = (supporting, opposing, pattern, measurements) => {
  const hasReasons = supporting.length > 0 || opposing.length > 0;
  const rows = [];
  if (hasReasons && pattern) {
    rows.push({
      label: 'Pattern',
      text: outlookLabel(pattern.type) + ' · ' + outlookLabel(pattern.state),
    });
  }
  // The compact summary already shows the first measurement if it has neither
  // a narrative reason nor a pattern. Do not repeat it in the extra space.
  const available = !hasReasons && !pattern ? measurements.slice(1) : measurements;
  const groups = measurementGroups
    .map(([group, labels]) => ({
      group,
      label: labels[0],
      metrics: available.filter(([label]) => labels.includes(label)),
    }))
    .filter(({ metrics }) => metrics.length > 0);

  const reasons = [];
  for (let index = 1; index < Math.max(supporting.length, opposing.length); index++) {
    if (supporting[index]) reasons.push({ label: 'Supporting', text: supporting[index] });
    if (opposing[index]) reasons.push({ label: 'Opposing', text: opposing[index] });
  }
  const ranked = [
    ...rows,
    ...groups.slice(0, 1),
    ...reasons.slice(0, 2),
    ...groups.slice(1, 2),
    ...reasons.slice(2),
    ...groups.slice(2),
  ];
  // Fit the highest-priority rows first. Read the narrative together, then
  // show price levels, momentum and structure in the same order at every size.
  return ranked
    .map((row, priority) => ({ ...row, priority }))
    .sort((left, right) => (readingOrder[left.group] ?? 0) - (readingOrder[right.group] ?? 0));
};

const AdditionalChartEvidence = ({ supporting, opposing, pattern, measurements }) => {
  const slotRef = useRef(null);
  const [visible, setVisible] = useState(null);
  const hasSpace = visible !== null;
  const rows = useMemo(
    () => additionalRows(supporting, opposing, pattern, measurements),
    [supporting, opposing, pattern, measurements],
  );
  // A live issue can refresh values in place. Row size changes are observed
  // directly; only a change of row identities or priorities needs to rebind.
  const layoutKey = rows.map((row) => row.label + '/' + row.priority).join('|');
  useLayoutEffect(() => {
    const slot = slotRef.current;
    if (!slot || typeof ResizeObserver === 'undefined') return;
    const list = slot.firstElementChild;
    const candidates = Array.from(list?.children ?? [])
      .map((row, index) => ({ row, index, priority: Number(row.dataset.priority) }))
      .sort((left, right) => left.priority - right.priority);
    const measure = () => {
      const { width, height } = slot.getBoundingClientRect();
      if (width <= 0 || height <= 0) {
        setVisible(null);
        return;
      }
      const fitting = [];
      let remaining = height;
      if (list) {
        const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
        candidates.forEach(({ row, index }) => {
          const rowHeight = row.getBoundingClientRect().height;
          const cost = rowHeight + (fitting.length ? gap : 0);
          if (rowHeight > 0 && cost <= remaining) {
            fitting.push(index);
            remaining -= cost;
          }
        });
      }
      setVisible((previous) =>
        previous?.length === fitting.length && fitting.every((index, i) => previous[i] === index)
          ? previous
          : fitting,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(slot);
    // Rows outside the visible budget retain the same width for measurement.
    // This also picks up wrapping and font changes without resizing the panel.
    candidates.forEach(({ row }) => observer.observe(row));
    return () => observer.disconnect();
  }, [hasSpace, layoutKey]);

  if (!rows.length) return null;
  return (
    <div ref={slotRef} className="chart-evidence-extra">
      {hasSpace && (
        <div className="chart-evidence-extra-list">
          {rows.map(({ label, text, metrics, priority }, index) => {
            const hidden = !visible.includes(index) || undefined;
            if (metrics) {
              return (
                <dl
                  key={label}
                  data-priority={priority}
                  aria-hidden={hidden}
                  className="chart-evidence-extra-row chart-metrics"
                >
                  {metrics.map(([metric, value, format]) => (
                    <div key={metric}>
                      <dt>{metric}</dt>
                      <dd>{format(value)}</dd>
                    </div>
                  ))}
                </dl>
              );
            }
            return (
              <p
                key={label + '/' + index}
                data-priority={priority}
                aria-hidden={hidden}
                className="chart-evidence-extra-row chart-note"
              >
                <strong>{label}</strong> {text}
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default AdditionalChartEvidence;
