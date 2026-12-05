const currencyFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const roundDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
const roundDay = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const roundTime = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});

export const formatRoundDate = (timestamp) => roundDate.format(timestamp);

export const formatRoundTimeRange = (startsAt, expiresAt) => {
  const start = new Date(startsAt);
  const end = new Date(expiresAt);
  if (roundDate.format(start) !== roundDate.format(end)) {
    return `${roundTime.format(start)} – ${roundDate.format(end)}, ${roundTime.format(end)}`;
  }
  // Intl can collapse two different offsets into a single zone during a clock change.
  if (start.getTimezoneOffset() !== end.getTimezoneOffset()) {
    return `${roundTime.format(start)} – ${roundTime.format(end)}`;
  }
  return roundTime.formatRange(start, end);
};

export const formatRoundLabel = (startsAt, expiresAt) =>
  `${roundDay.format(startsAt)} · ${formatRoundTimeRange(startsAt, expiresAt)}`;

export const formatPrice = (value) =>
  Number.isFinite(value) ? currencyFormatter.format(value) : '—';

export const formatPercent = (value, fractionDigits = 1) =>
  Number.isFinite(value) ? `${(value * 100).toFixed(fractionDigits)}%` : '—';

export const formatTime = (value) =>
  Number.isFinite(value)
    ? new Date(value).toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : '—';

export function formatCountdown(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}

export const formatDateTime = (value) =>
  Number.isFinite(value)
    ? new Date(value).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        timeZoneName: 'short',
      })
    : '—';
