import { COINBASE_CLOSE_RISK } from '../utils/recoveryHistory.config';
import RoundCallStatus from './RoundCallStatus';
import RoundRecoveryRequirement from './RoundRecoveryRequirement';
import ContextualAssessment from '../../ContextualForecast/components/ContextualAssessment';
import { formatDateTime, formatPrice } from '@/utils/format.utils';
import { outlookLabel } from '../../../utils/outlookDisplay.utils';
import { getRoundCallStatus } from '../utils/roundCallStatus.utils';

const RoundMonitoring = ({ monitoring, opening, now, compact = false }) => {
  const { assessment, checked, unavailable } = monitoring ?? {};
  const matches =
    assessment &&
    (!opening ||
      (assessment.round.key === opening.round?.key &&
        (opening.technicalIssuedAt == null ||
          assessment.openingIssuedAt === opening.technicalIssuedAt) &&
        (opening.decision == null ||
          (assessment.openingDecisionAt === opening.decision.issuedAt &&
            (!assessment.thesis?.side || assessment.thesis.side === opening.decision.side)))));
  const outcome = matches ? assessment.outcome?.result : null;
  const thesis = matches && !outcome ? assessment.thesis : null;
  const recovery = thesis?.recovery;
  const estimate = matches && assessment.recoveryEstimate;
  const risk = thesis?.settlementRisk;
  const coinbase = risk?.version === COINBASE_CLOSE_RISK;
  const readingAt = Math.max(now ?? 0, monitoring?.receivedAt ?? 0);
  const closed = matches && readingAt >= assessment.round.expiresAt;
  // Persisted observations span ten seconds. Allow time for the active poll to return.
  const live =
    matches &&
    !unavailable &&
    !closed &&
    readingAt >= assessment.issuedAt &&
    (!coinbase || !risk.anchorAt || readingAt - risk.anchorAt <= 20_000) &&
    readingAt - assessment.observedAt < 15_000;
  const tradeOpening = thesis?.monitoringMethod === 'coinbase-trade-trend';
  const trades = tradeOpening && thesis.evidence;
  const freshTrades = trades?.latest && readingAt - trades.latest.eventAt <= 20_000;
  const tradeReading = tradeOpening && live && (
    <p className="chart-note">
      {freshTrades ? (
        <>
          Coinbase trades{' '}
          {thesis.status === 'strengthening'
            ? 'moved in favor of'
            : thesis.status === 'deteriorating'
              ? 'moved against'
              : 'were flat for'}{' '}
          the original {thesis.side} call. {trades.count} observed trades went from{' '}
          {formatPrice(trades.first.price)} to {formatPrice(trades.latest.price)} by{' '}
          {formatDateTime(trades.latest.eventAt)}.
        </>
      ) : thesis.reason === 'waiting_for_second_in_round_coinbase_trade' ? (
        'One Coinbase trade has arrived since the round opened. A second trade is needed to evaluate the trend.'
      ) : (
        'Waiting for fresh Coinbase trades to evaluate the original trade trend.'
      )}
    </p>
  );
  const missing = unavailable
    ? 'Monitoring unavailable. Retrying.'
    : !opening?.decision && opening?.probabilistic?.direction
      ? 'V2 skipped this round. See Model research for experimental monitoring.'
      : ['missed-opening', 'unrecorded-opening'].includes(opening?.status)
        ? 'No recorded opening to monitor.'
        : opening?.status === 'awaiting-opening'
          ? 'Monitoring begins when the opening is recorded.'
          : !checked
            ? 'Checking for an assessment…'
            : opening
              ? 'Waiting for an assessment of the recorded opening.'
              : 'Waiting for an opening record.';
  const callStatus = thesis && (
    <RoundCallStatus
      thesis={thesis}
      now={readingAt}
      issuedAt={assessment.issuedAt}
      live={live}
      closed={closed}
      failed={monitoring?.refreshFailed || unavailable}
      recoveryEstimate={assessment.recoveryEstimate}
    />
  );
  const contextReading = live &&
    !outcome &&
    !monitoring?.refreshFailed &&
    assessment.contextual && (
      <ContextualAssessment assessment={assessment.contextual} compact={compact} />
    );
  const waiting = (
    <p className="chart-note">
      {['UP', 'DOWN'].includes(opening?.decision?.side) &&
        opening.decision.issuedAt <= readingAt &&
        opening.round?.startsAt <= readingAt &&
        readingAt < opening.round.expiresAt && (
          <>
            <strong>{opening.probabilistic ? 'Insufficient evidence' : 'HOLD'}</strong>
            {' · '}
          </>
        )}
      <span>{missing}</span>
    </p>
  );
  const recoveryReading = (
    <RoundRecoveryRequirement
      requirement={recovery?.requirement}
      settlementWarning={
        Boolean(risk) && ['weakening', 'confirmed-reversal'].includes(getRoundCallStatus(thesis))
      }
      side={opening?.decision?.side ?? thesis?.side}
      live={live}
      closed={closed}
      compact={compact}
    />
  );
  const averaging = live &&
    thesis?.closingAverage &&
    !assessment.recoveryEstimate?.settlement?.observedCount && (
      <p className="chart-note">
        Kalshi averages 60 BRTI readings in the final minute. The Coinbase close estimate cannot
        measure the portion already averaged.
      </p>
    );
  if (compact) {
    return (
      <section className="live-round-warnings" aria-label="Live round warnings">
        {recoveryReading}
        {callStatus}
        {contextReading}
        {averaging}
        {tradeReading}
        {!thesis && !outcome && waiting}
        {outcome && (
          <p className="round-action">Official result · {outcome === 'yes' ? 'UP' : 'DOWN'}</p>
        )}
      </section>
    );
  }
  return (
    <section className="round-monitoring" aria-label="Round monitoring">
      <h3>Round monitoring</h3>
      {!matches ? (
        waiting
      ) : (
        <>
          {recoveryReading}
          {callStatus}
          {contextReading}
          {live && estimate && !monitoring?.refreshFailed && (
            <div className="chart-note">
              {Number.isFinite(estimate.probabilityUp) && (
                <p>
                  Estimated UP {Math.round(estimate.probabilityUp * 100)}% · DOWN{' '}
                  {Math.round((1 - estimate.probabilityUp) * 100)}%
                </p>
              )}
              {Number.isFinite(estimate.changeSinceOpening) && (
                <p>
                  Win probability change since V3 opening ·{' '}
                  {Math.round(estimate.changeSinceOpening * 100)} percentage points
                </p>
              )}
              {Number.isFinite(estimate.distanceFromTarget) && (
                <p>
                  Coinbase minus target · {formatPrice(estimate.distanceFromTarget)} · remaining
                  volatility{' '}
                  {Number.isFinite(estimate.remainingVolatility)
                    ? formatPrice(estimate.remainingVolatility)
                    : 'unavailable'}
                </p>
              )}
              {typeof estimate.invalidated === 'boolean' && (
                <p>Technical invalidation level {estimate.invalidated ? 'breached' : 'intact'}</p>
              )}
              {Number.isFinite(estimate.settlement?.observedAverage) && (
                <p>Observed BRTI mean · {formatPrice(estimate.settlement.observedAverage)}</p>
              )}
              {Number.isFinite(estimate.settlement?.coinbaseAverage) && (
                <p>
                  Coinbase proxy mean · {formatPrice(estimate.settlement.coinbaseAverage)} across{' '}
                  {estimate.settlement.coinbaseCount} samples
                </p>
              )}
            </div>
          )}
          {averaging}
          {tradeReading}
          <p className="chart-note">
            {live ? 'Assessed' : 'Last assessment'}{' '}
            <time dateTime={new Date(assessment.observedAt).toISOString()}>
              {formatDateTime(assessment.observedAt)}
            </time>
          </p>

          {['yes', 'no'].includes(outcome) && (
            <p className="round-action">Official result · {outcome === 'yes' ? 'UP' : 'DOWN'}</p>
          )}
          {thesis && (
            <>
              {coinbase && risk.status === 'available' && risk.sampleCount > 0 && (
                <>
                  <h4>Coinbase close estimate</h4>
                  <p className="chart-note">
                    {risk.sampleCount} comparable historical windows · projected Coinbase minute
                    close (10th–90th percentile) {formatPrice(risk.projectedClose?.p10)} to{' '}
                    {formatPrice(risk.projectedClose?.p90)}. Kalshi reports the official result
                    separately.
                  </p>
                  <dl className="chart-metrics">
                    <div>
                      <dt>Coinbase at assessment</dt>
                      <dd>{formatPrice(risk.currentPrice)}</dd>
                    </div>
                    <div>
                      <dt>Settlement target</dt>
                      <dd>{formatPrice(risk.target)}</dd>
                    </div>
                  </dl>
                </>
              )}
              <dl className="chart-metrics">
                <div>
                  <dt>{tradeOpening ? 'Opening chart levels' : 'Chart structure'}</dt>
                  <dd>
                    {tradeOpening
                      ? 'Unavailable for a trade-only opening'
                      : outlookLabel(thesis.status)}
                  </dd>
                </div>
                {thesis.regime && (
                  <div>
                    <dt>Short-term chart direction</dt>
                    <dd>{outlookLabel(thesis.regime)}</dd>
                  </div>
                )}
                {thesis.marketRegime && (
                  <div>
                    <dt>Market regime at assessment</dt>
                    <dd>
                      {outlookLabel(thesis.marketRegime.regime)}
                      {thesis.marketRegime.changedSinceOpening &&
                        ' · Conditions changed since opening'}
                    </dd>
                  </div>
                )}
                {Number.isFinite(thesis.marketRegime?.invalidationBuffer) && (
                  <div>
                    <dt>Extra distance to confirm a break</dt>
                    <dd>{formatPrice(thesis.marketRegime.invalidationBuffer)}</dd>
                  </div>
                )}
                {Number.isFinite(thesis.evidence?.price) && (
                  <div>
                    <dt>Observed price</dt>
                    <dd>{formatPrice(thesis.evidence.price)}</dd>
                  </div>
                )}
                {Number.isFinite(thesis.evidence?.invalidation?.price) && (
                  <div>
                    <dt>Opening invalidation level</dt>
                    <dd>{formatPrice(thesis.evidence.invalidation.price)}</dd>
                  </div>
                )}
              </dl>
              {thesis.reason && !tradeOpening && (
                <p className="chart-note">{outlookLabel(thesis.reason)}</p>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
};

export default RoundMonitoring;
