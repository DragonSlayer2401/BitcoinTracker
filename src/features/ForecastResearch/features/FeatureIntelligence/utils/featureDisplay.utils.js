import { formatDateTime, formatPercent } from '@/utils/format.utils';
import { ABLATIONS } from './featureResearch.config';
import {
  checkpointLabel,
  modelLabels,
} from '@/features/Forecasting/features/ContextualForecast/utils/contextDisplay.utils';

export const words = (label) => String(label ?? '—').replaceAll('_', ' ');
export const groupLabel = (family) => ABLATIONS[family] ?? words(family);
export const yesNo = (value) => (value == null ? '—' : value ? 'Yes' : 'No');
export const decimal = (value) =>
  Number.isFinite(value) ? Number(value.toPrecision(5)).toString() : '—';
export const signed = (value) => (value > 0 ? '+' : '') + decimal(value);
export const points = (value) => (Number.isFinite(value) ? signed(100 * value) + ' pp' : '—');
export const amount = (value) =>
  Number.isFinite(value) ? (value < 0 ? '−' : '') + '$' + decimal(Math.abs(value)) : '—';
export const reading = (value) => {
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (typeof value === 'number') return decimal(value);
  if (typeof value === 'boolean') return yesNo(value);
  return value ?? '—';
};
export const modelName = (model) =>
  model.checkpoint && modelLabels[model.name]
    ? ['V3.1', checkpointLabel(model.checkpoint), modelLabels[model.name]].join(' · ')
    : model.label;
export const predictionLabel = (prediction) =>
  [
    formatDateTime(prediction.startsAt),
    prediction.direction,
    Number.isFinite(prediction.probabilityUp) && formatPercent(prediction.probabilityUp) + ' UP',
    prediction.outcome ? 'Settled ' + prediction.outcome : 'Pending',
  ]
    .filter(Boolean)
    .join(' · ');
