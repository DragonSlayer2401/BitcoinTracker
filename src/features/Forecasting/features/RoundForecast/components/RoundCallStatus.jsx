import { formatDateTime, formatPercent, formatPrice } from '@/utils/format.utils';
import { outlookLabel } from '../../../utils/outlookDisplay.utils';
import { getRoundCallStatus } from '../utils/roundCallStatus.utils';

const reasons = {
  fresh_coinbase_trade_required: 'Waiting for a fresh Coinbase BTC-USD trade.',
  insufficient_recent_coinbase_volatility:
    'Five completed Coinbase minutes with price variation are needed.',
  insufficient_comparable_coinbase_windows:
    'Too few comparable Coinbase price windows to estimate closing risk.',
  opposing_regime: 'The current price trend opposes the opening call.',
  confirmed_opposing_formation: 'An opposing chart pattern was confirmed.',
  developing_opposing_formation: 'An opposing chart pattern is developing.',
  awaiting_confirmed_reclaim: 'Price has yet to close back inside the opening level.',
  boundary_deterioration: 'The price level supporting the call is weakening.',
  opening_boundary_reclaimed: 'Price recovered the opening level.',
  original_invalidation_or_boundary_breached: 'Price broke the level supporting the opening call.',
  failed_reclaim_with_structural_break: 'Price broke the opening level and failed to recover it.',
  corroborated_structural_failure: 'Price broke the opening level with confirming evidence.',
  opening_price_series_or_cutoff_mismatch:
    'The recorded price series or observation time did not match the opening.',
  missing_completed_opening_timeframe_bars:
    'Recent completed candles from the opening feed are unavailable.',
  missing_monitoring_issue: 'There is no new price observation for the opening feed.',
  missing_observed_price_bars: 'The opening feed has no recorded candles for this check.',
};

const describeTrigger = (thesis) => {
  const { evidence, reason, regime, sourceId } = thesis.triggerEvidence ?? thesis;
  if (!evidence) return null;
  const invalidation = evidence?.invalidation;
  const up = thesis.side === 'UP';
  const boundary = evidence?.boundaries?.find(
    (level) => level.breached && level.role === (up ? 'support' : 'resistance'),
  );
  const level = invalidation?.breached ? invalidation : boundary;
  const price = level?.price ?? (up ? level?.lower : level?.upper);
  const frame = level?.intervalSeconds ?? evidence?.workingFrameSeconds;
  const details = [];
  if (Number.isFinite(price) && level?.consecutiveOutside > 0 && Number.isFinite(frame)) {
    const count = level.consecutiveOutside;
    const source = sourceId ? outlookLabel(sourceId) : 'Price';
    const interval = frame % 60 === 0 ? frame / 60 + '-minute' : frame + '-second';
    details.push(
      `${source} closed ${up ? 'below' : 'above'} ${formatPrice(price)} on ${count} ${count > 1 ? 'consecutive ' : ''}${interval} ${count === 1 ? 'candle' : 'candles'}.`,
    );
  }
  if (evidence?.failedRetest)
    details.push('Price retested the broken level and failed to recover it.');
  if (evidence?.adverseRegime && ['bearish', 'bullish'].includes(regime))
    details.push(`The price trend was ${regime}.`);
  if (evidence?.opposingFormation?.state === 'confirmed')
    details.push('An opposing chart pattern was confirmed.');
  if (evidence?.originalFailure) details.push('The opening chart pattern failed.');
  return details.join(' ') || reasons[reason];
};

const describeUnavailable = (thesis) => {
  const mismatch = thesis.mismatch;
  if (mismatch?.field === 'issue.series.sourceId')
    return `The opening used ${outlookLabel(mismatch.expected)}. This check received ${mismatch.observed ? outlookLabel(mismatch.observed) : 'no price source'}.`;
  if (mismatch)
    return `${outlookLabel(thesis.reason)} · ${mismatch.field} (expected ${mismatch.expected ?? 'unavailable'}, received ${mismatch.observed ?? 'unavailable'}).`;
  if (
    thesis.evidence &&
    thesis.technicalDirection !== { UP: 'bullish', DOWN: 'bearish' }[thesis.side]
  )
    return 'The saved price outlook does not match the opening call.';
  return reasons[thesis.reason] ?? outlookLabel(thesis.reason);
};

const RoundCallStatus = ({ thesis, issuedAt, now, live, closed, failed, recoveryEstimate }) => {
  const risk = thesis.settlementRisk;
  const status = live && !risk ? 'unavailable' : getRoundCallStatus(thesis);
  const side = thesis.side;
  const confirmed = status === 'confirmed-reversal';
  const warning = confirmed || status === 'weakening';
  const when = thesis.statusSince ?? issuedAt;
  const triggerRisk = thesis.triggerEvidence?.settlementRisk;
  const chartTrigger = warning && describeTrigger(thesis);
  const hasSide = ['UP', 'DOWN'].includes(side);
  const labels = {
    'confirmed-reversal': `Confirmed reversal against the original ${side} call.`,
    weakening: `Evidence is weakening for the original ${side} call.`,
    supported: `Original ${side} call stands.`,
    unavailable: 'Monitoring unavailable.',
  };
  const stale = !live && !closed;
  const heading = closed ? 'Round closed.' : stale ? 'Monitoring unavailable.' : labels[status];
  if (recoveryEstimate && !closed) {
    const current = live && !failed && recoveryEstimate.direction === side;
    const estimate = current ? recoveryEstimate.status : 'Insufficient evidence';
    const recoveryStatus = ['Likely reversal', 'High loss probability'].includes(estimate)
      ? 'confirmed-reversal'
      : estimate === 'Deteriorating'
        ? 'weakening'
        : 'unavailable';
    const { probabilityWin, settlement } = recoveryEstimate;
    return (
      <div className="round-call-status" data-status={recoveryStatus}>
        <p className="round-status-label" role="status">
          Original {side} call · {estimate}
        </p>
        {current && Number.isFinite(probabilityWin) && (
          <p className="chart-note">
            Estimated win probability {Math.round(probabilityWin * 100)}% ·{' '}
            {recoveryEstimate.sampleCount} comparable settlements. Calibration under review.
          </p>
        )}
        {current && settlement?.observedCount > 0 && (
          <p className="chart-note">
            BRTI · {settlement.observedCount} of 60 samples received.
            {Number.isFinite(settlement.requiredRemainingAverage) && (
              <>
                {' '}
                Average needed to reach the unrounded target over {settlement.remainingCount}{' '}
                remaining samples · {formatPrice(settlement.requiredRemainingAverage)}.
              </>
            )}
          </p>
        )}
        {current && risk?.status === 'available' && (
          <p className="chart-note">
            Coinbase benchmark · {formatPercent(risk.adverseProbability)} estimated chance of an
            unfavorable minute close.
          </p>
        )}
        {!live && <p className="chart-note">Waiting for a fresh price assessment.</p>}
      </div>
    );
  }
  return (
    <div className="round-call-status" data-status={live ? status : 'unavailable'}>
      <p className="round-status-label" role="status">
        {heading}
      </p>
      {!closed && hasSide && (
        <p className="chart-note">
          <strong>
            {live &&
            confirmed &&
            thesis.guidance === 'CONSIDER_EARLY_SALE' &&
            now < thesis.guidanceValidUntil
              ? 'Consider an early sale'
              : 'HOLD'}
          </strong>
          {live && status !== 'unavailable' && Number.isFinite(risk?.adverseProbability) && (
            <>
              {' '}
              · {formatPercent(risk.adverseProbability)} estimated chance of an unfavorable Coinbase
              minute close
              {risk.sampleCount > 0 &&
                Number.isInteger(risk.adverseCount) &&
                ` (${risk.adverseCount} of ${risk.sampleCount} comparable Coinbase windows)`}
              .
            </>
          )}
        </p>
      )}
      {stale && (
        <p className="chart-note">
          {failed ? 'Refresh unavailable. Retrying.' : 'Waiting for a fresh price assessment.'}
        </p>
      )}
      {warning && (
        <>
          {(stale || closed) && (
            <p className="chart-note">Last recorded warning · {labels[status]}</p>
          )}
          <p className="chart-note">
            {confirmed ? 'Confirmed' : 'Warning issued'}{' '}
            <time dateTime={new Date(when).toISOString()}>{formatDateTime(when)}</time>
          </p>
          {Number.isFinite(triggerRisk?.adverseProbabilityLowerBound) && (
            <p className="chart-note">
              At the start of the warning, the lower estimate of loss risk was{' '}
              {formatPercent(triggerRisk.adverseProbabilityLowerBound)}.
            </p>
          )}
          {chartTrigger && <p className="chart-note">{chartTrigger}</p>}
        </>
      )}
      {live && status === 'unavailable' && (
        <p className="chart-note">
          {thesis.mismatch
            ? describeUnavailable(thesis)
            : risk?.reason
              ? (reasons[risk.reason] ?? outlookLabel(risk.reason))
              : !risk && hasSide
                ? 'Waiting for a current risk assessment.'
                : describeUnavailable(thesis)}
        </p>
      )}
    </div>
  );
};

export default RoundCallStatus;
