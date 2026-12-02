import {
  getTradingSpecificationProblem,
  isTradingPriceValid,
  isTradingQuantityValid,
} from '../../../utils/tradingSpecification.utils';

const money = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

export const formatAdvisorMoney = (value) => (Number.isFinite(value) ? money.format(value) : '—');
export const formatAdvisorQuantity = (value) =>
  Number.isFinite(value) ? value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—';
export const getAdvisorSideLabel = (side) => (side === 'yes' ? 'UP' : side === 'no' ? 'DOWN' : '');

const reasons = {
  market_specification_unverified:
    'Trading is paused because the market rules or quantity requirements could not be fully verified.',
  market_specification_conflict:
    'Trading is paused because the market specification conflicts with this contract.',
  invalid_market_price_or_quantity:
    'Trading is paused because a price or quantity does not match this market’s verified increments.',
  invalid_market_quote:
    'Trading is paused because the quote does not satisfy this market’s verified data contract.',
  provider_authentication_failed: 'The AI provider rejected the configured API key.',
  provider_access_denied: 'The API key does not have access to the AI provider or model.',
  provider_quota_exhausted:
    'The AI API account has no available credits or has reached its spending limit. Restore API credits or quota, then restart collection.',
  provider_rate_limited: 'The AI provider is temporarily rate limiting requests.',
  provider_request_rejected: 'The AI provider rejected the assessment request format.',
  provider_http_error: 'The AI provider could not complete the assessment request.',
  risk_valuation_unavailable_or_stale:
    'New entries need a fresh estimate of the account’s sale value.',
  equity_drawdown_limit:
    'The account drawdown stop has paused new entries. Existing positions can still be sold.',
  daily_equity_loss_limit: 'The daily account-loss limit has paused new entries.',
  portfolio_loss_capacity_exhausted:
    'Insufficient loss capacity: the account has no remaining loss budget for a new entry.',
  insufficient_loss_capacity:
    'Insufficient loss capacity: the remaining risk budget cannot cover a qualifying entry, including fees and slippage.',
  loss_cooldown: 'Waiting after a losing trade before considering another entry.',
  reentry_cooldown: 'Waiting after the last sale before considering another entry.',
  partial_delayed_snapshot_simulation:
    'Available contracts filled; the unfilled remainder was canceled.',
  outside_active_contract: 'Wait for an open Kalshi event before considering a trade.',
  forecast_source_retired: 'The unfilled order predates chart settlement forecasts.',
  forecast_unavailable_or_stale: 'A fresh, matching probability estimate is unavailable.',
  book_unavailable_or_noncausal: 'A fresh order book is needed before estimating a fill.',
  book_unavailable_or_stale: 'The order book is missing or stale.',
  crossed_book: 'The order book is inconsistent. Wait for a fresh reading.',
  fees_unavailable: 'Current trading fees could not be verified.',
  portfolio_unavailable: 'Available paper capital or positions could not be verified.',
  position_contract_mismatch: 'The saved position does not match this event.',
  position_already_reserved: 'An existing position is reserved for a pending sale.',
  reduce_at_better_than_hold_value:
    'Selling part of this position is estimated to be worth more than holding it.',
  sale_better_than_hold_value:
    'Selling now is estimated to be worth more than holding to settlement, after costs and uncertainty.',
  insufficient_exit_depth: 'There are not enough displayed buyers for an estimated exit.',
  hold_value_exceeds_sale:
    'Keep the position. At the last review, holding was estimated to be worth more than selling after trading costs.',
  daily_loss_limit: 'The daily realized loss threshold has stopped new entries.',
  cash_reserve_limit: 'Keep the remaining cash reserve available.',
  open_risk_limit: 'The account has reached its open risk limit.',
  fee_adjusted_entry_edge:
    'The estimated settlement value exceeds the purchase cost after fees, slippage and a caution margin.',
  insufficient_entry_edge_or_depth:
    'This older assessment did not record which entry restriction applied.',
  insufficient_entry_edge:
    'Insufficient edge: executable prices do not leave enough estimated advantage after fees, slippage and the caution margin.',
  missing_entry_depth:
    'Missing depth: the displayed order book cannot fill one contract for an entry.',
  fee_adjusted_exit_target:
    'Reassess selling if buyers reach this fee-adjusted price and the probability estimate still supports it.',
  delayed_snapshot_simulation: 'Simulated fill using a later order book.',
  execution_window_expired:
    'Expired execution: the allowed fill window elapsed without a simulated fill.',
  insufficient_execution_depth:
    'Missing depth: there is not enough displayed liquidity for the simulated order.',
  execution_edge_lost:
    'Insufficient edge: the later execution price no longer meets the required advantage.',
  no_causal_execution_book: 'No new order book was available for the fill attempt.',
  pending_execution: 'An earlier paper order is still waiting for its fill attempt.',
  too_close_to_settlement: 'The event is too close to settlement for a new entry.',
  unsupported_fee_schedule: 'The current fee schedule is not supported by this experiment.',
};

export const getAdvisorReason = (reason) =>
  typeof reason === 'string' && reason
    ? (reasons[reason] ?? reason.replaceAll('_', ' '))
    : 'Waiting for the next recorded evaluation.';

/** Cached ledger balances are current only while their successful snapshot is recent. */
export function hasFreshAdvisorReport(report, now) {
  return Boolean(
    Number.isFinite(now) &&
    Number.isFinite(report?.asOf) &&
    report.asOf > 0 &&
    report.asOf <= now &&
    now - report.asOf < 30_000,
  );
}

/** A stored suggestion is actionable only for this open contract and a recent collector cycle. */
export const hasFreshAdvisorAdvice = ({ advice, collector, market, now }) => {
  return Boolean(
    Number.isFinite(now) &&
    advice &&
    ['buy', 'sell', 'hold', 'wait'].includes(advice.action) &&
    (advice.action === 'wait' || ['yes', 'no'].includes(advice.side)) &&
    Number.isFinite(advice.evaluatedAt) &&
    advice.evaluatedAt <= now &&
    now - advice.evaluatedAt < 30_000 &&
    (!Number.isFinite(advice.validUntil) || now < advice.validUntil) &&
    !['filled', 'no-fill'].includes(advice.executionStatus) &&
    collector?.status === 'running' &&
    Number.isFinite(collector.heartbeatAt) &&
    collector.heartbeatAt <= now &&
    now - collector.heartbeatAt < 30_000 &&
    market &&
    !getTradingSpecificationProblem(market) &&
    !getTradingSpecificationProblem(advice.contract) &&
    (!['buy', 'sell'].includes(advice.action) ||
      (isTradingPriceValid(advice.limitPrice, market, advice.side) &&
        isTradingQuantityValid(advice.quantity, market))) &&
    market.startsAt <= now &&
    market.expiresAt > now &&
    advice.contract?.ticker === market.ticker &&
    advice.contract?.target === market.target &&
    advice.contract?.expiresAt === market.expiresAt,
  );
};
