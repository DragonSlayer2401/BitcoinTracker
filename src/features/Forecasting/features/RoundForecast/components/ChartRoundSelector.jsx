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
  const active = getOpeningRound(now);
  const starts = active
    ? Array.from(
        { length: 12 },
        (_, index) => active.startsAt - (index + 1) * openingRoundDurationMs,
      )
    : [];
  // Keep a review anchored if the live clock rolls past the oldest option.
  if (value != null && !starts.includes(value)) starts.push(value);
  return (
    <label className="d-flex align-items-center flex-wrap gap-2">
      Chart round (UTC)
      <select
        className="form-select form-select-sm w-auto"
        value={value ?? ''}
        onChange={(event) =>
          onChange(event.target.value === '' ? null : Number(event.target.value))
        }
      >
        <option value="">Live round</option>
        {starts.map((start) => (
          <option key={start} value={start}>
            {roundTime.formatRange(start, start + openingRoundDurationMs)}
          </option>
        ))}
      </select>
    </label>
  );
}
