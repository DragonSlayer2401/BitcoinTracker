import { useId, useMemo } from 'react';
import SearchableSelect from '@/components/SearchableSelect';
import { getOpeningRound, openingRoundDurationMs } from '../utils/roundSchedule.utils';

const roundTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export default function ChartRoundSelector({ now, value, onChange }) {
  const roundId = useId();
  const activeStart = getOpeningRound(now)?.startsAt;
  const options = useMemo(() => {
    const starts =
      activeStart == null
        ? []
        : Array.from(
            { length: 12 },
            (_, index) => activeStart - (index + 1) * openingRoundDurationMs,
          );
    // Keep a review anchored if the live clock rolls past the oldest option.
    if (value != null && !starts.includes(value)) starts.push(value);
    return [
      { value: null, label: 'Live round' },
      ...starts.map((start) => ({
        value: start,
        label: roundTime.formatRange(start, start + openingRoundDurationMs),
      })),
    ];
  }, [activeStart, value]);
  return (
    <div className="chart-context-field">
      <label htmlFor={roundId}>Chart round (UTC)</label>
      <SearchableSelect
        compact
        inputId={roundId}
        className="chart-round-select"
        options={options}
        value={options.find((option) => option.value === (value ?? null))}
        onChange={(option) => onChange(option.value)}
      />
    </div>
  );
}
