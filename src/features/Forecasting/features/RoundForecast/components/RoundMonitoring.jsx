import { useEffect, useId, useState } from 'react';
import SearchableSelect from '@/components/SearchableSelect';
import { formatCountdown, formatDateTime, formatPrice } from '@/utils/format.utils';
import { outlookLabel } from '../../../utils/outlookDisplay.utils';

const recoveryLabels = {
  unavailable: 'Recovery evidence is unavailable.',
  unresolved: 'The available paths leave recovery unresolved.',
  possible: 'The evaluated paths include both winning and losing closing averages.',
  adverse: 'Every evaluated closing average is adverse to the original side.',
  favorable: 'Every evaluated closing average favors the original side.',
  'locked-win':
    'The observed closing readings lock in a win for the original side under the settlement rules.',
  'locked-loss':
    'The observed closing readings lock in a loss for the original side under the settlement rules.',
};

const positionReasons = {
  net_exit_exceeds_locked_payout_and_reserve:
    'Selling at the available bids clears the locally bounded payout, costs and required margin.',
  winning_local_settlement_bound:
    'The observed closing readings already secure the winning payout under the rules.',
  net_exit_advantage_insufficient:
    'The quoted sale proceeds do not clear the required margin for an exit.',
  recovery_or_hold_value_unresolved:
    'The available evidence leaves the value of holding unresolved.',
  strong_structural_failure_unconfirmed:
    'The price evidence has yet to confirm a sustained failure.',
  held_side_has_no_matching_opening_thesis: 'The held side differs from the original opening call.',
  contracts_reserved_for_exit: 'A pending sale already reserves some contracts.',
  awaiting_entry_fill: 'The simulated order is awaiting its first fill.',
  entry_did_not_fill: 'The simulated order ended without a fill.',
  market_settled_without_observed_entry_fill: 'The contract settled without a recorded entry fill.',
  official_market_settlement: 'The exchange has published its settlement.',
};

const positionLabel = (position) => {
  const basis =
    position.basis === 'hypothetical'
      ? 'Hypothetical position'
      : position.account === 'paper'
        ? 'Paper account'
        : 'Simulated advisor account';
  return basis + (position.side ? ' · ' + position.side : '');
};

const PositionAdvice = ({ position, now, live, closed, compact = false }) => {
  const economics = position.economics;
  const validUntil = economics?.validUntil;
  const [expiredAt, setExpiredAt] = useState(null);
  useEffect(() => {
    if (!live || !Number.isSafeInteger(validUntil) || now >= validUntil) return;
    const timeout = setTimeout(() => setExpiredAt(validUntil), validUntil - now);
    return () => clearTimeout(timeout);
  }, [live, validUntil, now]);
  const quoteCurrent =
    live && Number.isSafeInteger(validUntil) && expiredAt !== validUntil && now < validUntil;
  const final = ['EXITED', 'SETTLED'].includes(position.action);
  const sell = ['SELL UP', 'SELL DOWN'].includes(position.action);
  const comparisonAvailable =
    Number.isFinite(economics?.netExitProceeds) && Number.isFinite(economics?.holdValue);
  const missingComparison =
    live &&
    !comparisonAvailable &&
    economics?.reason &&
    economics.reason !== position.reason &&
    position.action === 'HOLD — ELEVATED RISK';
  const actionableSale =
    quoteCurrent && comparisonAvailable && position.action === 'SELL ' + position.side;
  const action = final || (live && (!sell || actionableSale)) ? position.action : null;
  const quantity =
    Number.isFinite(position.quantity) && position.quantity > 0 ? position.quantity : null;
  const advice =
    action ??
    (closed
      ? 'Round closed'
      : sell && live && comparisonAvailable && Number.isSafeInteger(validUntil) && !quoteCurrent
        ? 'Exit quote expired'
        : 'Awaiting a fresh recommendation');
  const reason =
    action &&
    position.reason &&
    (positionReasons[position.reason] ?? outlookLabel(position.reason));
  if (compact) {
    return (
      <div className="position-reading" data-elevated={action === 'HOLD — ELEVATED RISK'}>
        <div className="position-reading-heading">
          <strong className="round-action" aria-live="polite">
            {advice}
          </strong>
          <span>{positionLabel(position)}</span>
        </div>
        {reason && <p className="chart-note">{reason}</p>}
      </div>
    );
  }
  return (
    <div className="round-advice">
      <h4>{positionLabel(position)}</h4>
      <p className="round-action">{advice}</p>
      {position.basis === 'hypothetical' && quantity && (
        <p className="chart-note">
          {quantity} {quantity === 1 ? 'contract' : 'contracts'} assumed
        </p>
      )}
      {position.basis === 'simulated' && (
        <p className="chart-note">
          {closed && position.holdingStatus === 'pending'
            ? 'No entry fill recorded'
            : outlookLabel(position.holdingStatus)}
          {quantity ? ' · ' + quantity + (quantity === 1 ? ' contract' : ' contracts') : ''}
          {Number.isFinite(position.fillAt) && ' · Entry filled ' + formatDateTime(position.fillAt)}
          {Number.isFinite(position.exitFillAt) &&
            ' · Sale filled ' + formatDateTime(position.exitFillAt)}
          {Number.isFinite(position.noFillAt) &&
            ' · Order unfilled ' + formatDateTime(position.noFillAt)}
        </p>
      )}
      {position.evidenceStatus === 'unavailable' && (
        <p className="chart-note">Account records unavailable.</p>
      )}
      {reason && <p className="chart-note">{reason}</p>}
      {missingComparison && (
        <p className="chart-note">Exit comparison · {outlookLabel(economics.reason)}</p>
      )}
      {quoteCurrent &&
        (Number.isFinite(economics.netExitProceeds) || Number.isFinite(economics.holdValue)) && (
          <dl className="chart-metrics" aria-label="Position economics">
            {Number.isFinite(economics.netExitProceeds) && (
              <div>
                <dt>Net sale proceeds</dt>
                <dd>{formatPrice(economics.netExitProceeds)}</dd>
              </div>
            )}
            {Number.isFinite(economics.holdValue) && (
              <div>
                <dt>Value of holding</dt>
                <dd>{formatPrice(economics.holdValue)}</dd>
              </div>
            )}
            {Number.isFinite(economics.fees) && (
              <div>
                <dt>Estimated sale fees</dt>
                <dd>{formatPrice(economics.fees)}</dd>
              </div>
            )}
            {Number.isFinite(economics.requiredAdvantage) && (
              <div>
                <dt>Required sale advantage</dt>
                <dd>{formatPrice(economics.requiredAdvantage)}</dd>
              </div>
            )}
          </dl>
        )}
    </div>
  );
};

const RoundMonitoring = ({ monitoring, opening, now, compact = false }) => {
  const [selectedPositionId, setSelectedPositionId] = useState(null);
  const positionId = useId();
  const { assessment, checked, unavailable } = monitoring ?? {};
  const matches =
    assessment &&
    (!opening ||
      (assessment.round.key === opening.round?.key &&
        (opening.technicalIssuedAt == null ||
          assessment.openingIssuedAt === opening.technicalIssuedAt) &&
        (opening.decision == null || assessment.openingDecisionAt === opening.decision.issuedAt)));
  const outcome = matches ? assessment.outcome?.result : null;
  const thesis = matches && !outcome ? assessment.thesis : null;
  const recovery = thesis?.recovery;
  const readingAt = Math.max(now ?? 0, monitoring?.receivedAt ?? 0);
  const closed = matches && readingAt >= assessment.round.expiresAt;
  // Persisted observations span ten seconds. Allow time for the active poll to return.
  const live =
    matches &&
    !unavailable &&
    !closed &&
    readingAt >= assessment.issuedAt &&
    readingAt - assessment.observedAt < 15_000;
  const timing = recovery?.firstReturnRangeMs;
  const missing = unavailable
    ? 'Monitoring unavailable. Retrying.'
    : ['missed-opening', 'unrecorded-opening'].includes(opening?.status)
      ? 'No recorded opening to monitor.'
      : opening?.status === 'awaiting-opening'
        ? 'Monitoring begins when the opening is recorded.'
        : !checked
          ? 'Checking for an assessment…'
          : opening
            ? 'Waiting for an assessment of the recorded opening.'
            : 'Waiting for an opening record.';
  const positions = (matches && assessment.positions) || [];
  const renderAdvice = (position) => (
    <PositionAdvice
      key={position.id}
      position={position}
      now={readingAt}
      live={live && !outcome}
      closed={closed}
      compact={compact}
    />
  );
  if (compact) {
    const choosePosition = positions.length > 2;
    const selected =
      choosePosition &&
      (positions.find(({ id }) => id === selectedPositionId) ??
        positions.find(({ holdingStatus }) => holdingStatus === 'held') ??
        positions[0]);
    const options = choosePosition
      ? positions.map((position, index) => ({
          value: position.id,
          label: index + 1 + '. ' + positionLabel(position),
        }))
      : [];
    return (
      <section className="position-guidance" aria-label="Position guidance">
        <div className="position-guidance-heading">
          <h3>Position guidance</h3>
          {choosePosition && (
            <SearchableSelect
              compact
              className="position-picker"
              inputId={positionId}
              aria-label="Position to inspect"
              options={options}
              value={options.find((option) => option.value === selected.id)}
              onChange={(option) => setSelectedPositionId(option.value)}
            />
          )}
        </div>
        {positions.length ? (
          <div className="position-readings">
            {selected ? renderAdvice(selected) : positions.map(renderAdvice)}
          </div>
        ) : (
          <p className="chart-note">{matches ? 'No position guidance recorded.' : missing}</p>
        )}
      </section>
    );
  }
  return (
    <section className="round-monitoring" aria-label="Round monitoring">
      <h3>Round monitoring</h3>
      {!matches ? (
        <p className="chart-note">{missing}</p>
      ) : (
        <>
          <p className="chart-note">
            {live ? 'Assessed' : 'Last assessment'}{' '}
            <time dateTime={new Date(assessment.observedAt).toISOString()}>
              {formatDateTime(assessment.observedAt)}
            </time>
          </p>
          {unavailable && <p className="chart-note">Refresh unavailable. Retrying.</p>}
          {['yes', 'no'].includes(outcome) && (
            <p className="round-action">Official result · {outcome === 'yes' ? 'UP' : 'DOWN'}</p>
          )}
          {thesis && (
            <>
              <dl className="chart-metrics">
                <div>
                  <dt>Current thesis</dt>
                  <dd>{outlookLabel(thesis.status)}</dd>
                </div>
                {thesis.regime && (
                  <div>
                    <dt>Market regime</dt>
                    <dd>{outlookLabel(thesis.regime)}</dd>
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
              {thesis.reason && <p className="chart-note">{outlookLabel(thesis.reason)}</p>}
            </>
          )}
          {recovery && (
            <>
              <h4>Recovery outlook</h4>
              <p className="chart-note">
                {recoveryLabels[recovery.status] ?? recoveryLabels.unavailable}
              </p>
              <dl className="chart-metrics">
                {Number.isFinite(timing?.earliest) && Number.isFinite(timing?.latest) && (
                  <div>
                    <dt>Return time on recovering paths</dt>
                    <dd>
                      {formatCountdown(timing.earliest)}
                      {timing.earliest !== timing.latest &&
                        ' – ' + formatCountdown(timing.latest)}{' '}
                      after assessment
                    </dd>
                  </div>
                )}
                {Number.isInteger(recovery.observedSlotCount) &&
                  Number.isInteger(recovery.futureSlotCount) && (
                    <div>
                      <dt>Closing window</dt>
                      <dd>
                        {recovery.observedSlotCount} readings observed · {recovery.futureSlotCount}{' '}
                        future
                        {recovery.missingElapsedSlotCount > 0 &&
                          ' · ' + recovery.missingElapsedSlotCount + ' missing'}
                      </dd>
                    </div>
                  )}
              </dl>
            </>
          )}
          {positions.map(renderAdvice)}
        </>
      )}
    </section>
  );
};

export default RoundMonitoring;
