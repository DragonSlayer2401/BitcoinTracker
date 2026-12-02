import { formatPrice } from '@/utils/format.utils';

const labels = {
  'cf-brti': 'CF Benchmarks BRTI',
  'coinbase-btc-usd': 'Coinbase BTC–USD',
  horizon_below_observed_resolution: 'This horizon is shorter than the available candle interval.',
  insufficient_contiguous_price_history: 'More consecutive closed candles are needed.',
};

export const outlookLabel = (value) => {
  if (typeof value !== 'string' || !value) return 'Unavailable';
  if (Object.hasOwn(labels, value)) return labels[value];
  const words = value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const horizonLabel = (seconds) => {
  if (!Number.isFinite(seconds)) return 'Unavailable';
  return seconds % 60 === 0 ? seconds / 60 + ' min' : seconds + ' sec';
};

export const signedPrice = (value) =>
  Number.isFinite(value) ? (value > 0 ? '+' : '') + formatPrice(value) : 'Unavailable';

export const intervalLabel = (interval) => {
  if (!Number.isFinite(interval?.lower) || !Number.isFinite(interval?.upper)) return 'Unavailable';
  return formatPrice(interval.lower) + ' to ' + formatPrice(interval.upper);
};
