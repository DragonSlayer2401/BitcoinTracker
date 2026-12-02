import { formatPrice } from '@/utils/format.utils';

const labels = {
  'cf-brti': 'CF Benchmarks BRTI',
  'coinbase-btc-usd': 'Coinbase BTC–USD',
  'bybit-btcusdt': 'Bybit BTCUSDT',
  no_model_artifact: 'No eligible directional model',
  no_joint_path_model: 'No joint BRTI path model',
  missing_price: 'No reference price',
  spot_proxy_only: 'Spot proxy only. An official BRTI side is unavailable',
  source_decimals_and_amendments_unavailable:
    'Original BRTI decimals and amendment history unavailable',
  missing_per_message_receipt: 'Individual receipt time unavailable',
  'research-unvalidated': 'Unvalidated research estimate',
  stale_price: 'Stale reference price',
  feed_gap: 'Feed gap',
  rsi: 'RSI',
  emaSpread: 'EMA spread',
  obvChange: 'OBV change',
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

export const intervalLabel = (interval, signed = false) => {
  if (!Number.isFinite(interval?.lower) || !Number.isFinite(interval?.upper)) return 'Unavailable';
  const format = signed ? signedPrice : formatPrice;
  return format(interval.lower) + ' to ' + format(interval.upper);
};

export const elapsedLabel = (milliseconds) => {
  if (!Number.isFinite(milliseconds)) return 'Unavailable';
  if (milliseconds < 1000) return Math.round(milliseconds) + ' ms';
  return Number((milliseconds / 1000).toFixed(1)) + ' sec';
};
