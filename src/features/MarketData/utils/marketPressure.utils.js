export const pressureDefinition = 'coinbase-15s-rms12-4x-5bp-v1';
export const pressureIntervalMs = 15_000;
export const pressureThresholdBps = (baselineRmsBps) => Math.max(5, 4 * baselineRmsBps);
