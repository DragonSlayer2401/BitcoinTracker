export const INCUMBENT_OPENING_VERSION = 'coinbase-opening-path-v1';
export const SUPPORT_OPENING_VERSION = 'coinbase-observed-support-up-v1';
export const isRecordedSupportVersion = (version) =>
  version === SUPPORT_OPENING_VERSION || version === 'observed-support-up-v1';
export const SUPPORT_TRIAL_START = Date.UTC(2026, 11, 7);
export const SUPPORT_TRIAL_ROUNDS = 384;
export const SETTLEMENT_GRACE_MS = 24 * 60 * 60_000;
