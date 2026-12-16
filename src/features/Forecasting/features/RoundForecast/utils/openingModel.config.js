export const INCUMBENT_OPENING_VERSION = 'coinbase-opening-path-v2';
export const SUPPORT_OPENING_VERSION = 'coinbase-observed-support-up-v2';
export const LEGACY_INCUMBENT_OPENING_VERSION = 'coinbase-opening-path-v1';
export const LEGACY_SUPPORT_OPENING_VERSION = 'coinbase-observed-support-up-v1';
export const NO_OPENING_PATTERN = 'no_supporting_chart_pattern';
export const LEGACY_DOWN_CONTINUATION_VERSION = 'coinbase-down-continuation-v1';
export const DOWN_CONTINUATION_VERSION = 'coinbase-down-continuation-v2';
export const isRecordedSupportVersion = (version) =>
  [SUPPORT_OPENING_VERSION, LEGACY_SUPPORT_OPENING_VERSION, 'observed-support-up-v1'].includes(
    version,
  );
export const isPatternOpeningVersion = (version) =>
  version === INCUMBENT_OPENING_VERSION || version === SUPPORT_OPENING_VERSION;
export const SUPPORT_TRIAL_START = Date.UTC(2026, 11, 7);
export const SUPPORT_TRIAL_ROUNDS = 384;
export const SETTLEMENT_GRACE_MS = 24 * 60 * 60_000;
