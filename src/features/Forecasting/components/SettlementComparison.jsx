import { formatDateTime, formatPercent, formatPrice } from '@/utils/format.utils';
import { horizonLabel, intervalLabel, outlookLabel } from '../utils/outlookDisplay.utils';

const getSettlementSide = (estimate) => {
  if (!Number.isFinite(estimate?.probabilityYes)) return null;
  if (estimate.probabilityYes === 0.5) return 'Even';
  return estimate.probabilityYes > 0.5 ? 'UP' : 'DOWN';
};

const SettlementEstimate = ({ title, estimate, isShadow = false }) => {
  const side = getSettlementSide(estimate);
  const official = estimate.officialResult;
  const model = isShadow ? estimate.modelUsed : estimate.modelId;
  const detail = estimate.reason || estimate.quality;
  return (
    <section className="outlook-estimate" aria-label={title}>
      <h4>{title}</h4>
      <p className="outlook-reading">
        <strong>{official ? 'Official ' + official.result : side || 'Unavailable'}</strong>
        {official && <span>{formatPrice(official.settlementPrice)}</span>}
        {!official && detail && <span>{outlookLabel(detail)}</span>}
      </p>
      {side && (
        <dl className="outlook-metrics">
          <div>
            <dt>UP / YES</dt>
            <dd>{formatPercent(estimate.probabilityYes)}</dd>
          </div>
          <div>
            <dt>DOWN / NO</dt>
            <dd>{formatPercent(estimate.probabilityNo)}</dd>
          </div>
        </dl>
      )}
      <dl className="outlook-metrics outlook-metadata">
        <div>
          <dt>Expected final average</dt>
          <dd>{formatPrice(estimate.expectedSettlement)}</dd>
        </div>
        <div>
          <dt>Final average range</dt>
          <dd>{intervalLabel(estimate.settlementInterval)}</dd>
        </div>
        {model && (
          <div>
            <dt>Model</dt>
            <dd>{model}</dd>
          </div>
        )}
        {estimate.modelVersion && (
          <div>
            <dt>Model version</dt>
            <dd>{estimate.modelVersion}</dd>
          </div>
        )}
        {!isShadow && Number.isFinite(estimate.asOf) && (
          <div>
            <dt>Incumbent as of</dt>
            <dd>{formatDateTime(estimate.asOf)}</dd>
          </div>
        )}
        {!isShadow && estimate.referenceSource && (
          <div>
            <dt>Price source</dt>
            <dd>{outlookLabel(estimate.referenceSource)}</dd>
          </div>
        )}
        {!isShadow && Number.isFinite(estimate.observedSampleCount) && (
          <div>
            <dt>Incumbent final-minute readings</dt>
            <dd>{estimate.observedSampleCount} / 60</dd>
          </div>
        )}
        {isShadow && (
          <div>
            <dt>Calibration</dt>
            <dd>{outlookLabel(estimate.calibrationStatus)}</dd>
          </div>
        )}
      </dl>
      {!isShadow && estimate.pressureAdjustments?.length > 0 && (
        <details className="outlook-details">
          <summary>Pressure adjustments</summary>
          <dl className="outlook-metrics outlook-metadata">
            {estimate.pressureAdjustments.map(({ sourceId, percentagePoints }) => (
              <div key={sourceId}>
                <dt>{outlookLabel(sourceId)}</dt>
                <dd>
                  {percentagePoints.toLocaleString('en-US', {
                    signDisplay: 'exceptZero',
                    maximumFractionDigits: 2,
                  })}{' '}
                  percentage points
                </dd>
              </div>
            ))}
          </dl>
          <p className="outlook-note">
            Each value measures how the model’s UP probability changed when it applied that source’s
            pressure. This measures model sensitivity only.
          </p>
        </details>
      )}
    </section>
  );
};

const SettlementComparison = ({ settlement, position, horizon, asOf }) => {
  const { incumbent, shadow, fallbackReason } = settlement;
  const incumbentSide = getSettlementSide(incumbent);
  const shadowSide = getSettlementSide(shadow);
  const disagreement = settlement.directionDisagreements?.[horizon?.horizonSeconds];
  return (
    <section className="outlook-section" aria-label="Kalshi settlement comparison">
      <h3>Kalshi settlement comparison</h3>
      <p className="outlook-note">
        UP / YES requires a final BRTI average at or above the target. DOWN / NO requires an average
        below it.
      </p>
      <div className="outlook-comparison">
        <SettlementEstimate title="Incumbent · selected estimate" estimate={incumbent} />
        <SettlementEstimate title="V2 · comparison only" estimate={shadow} isShadow />
      </div>
      {incumbent.available && Number.isFinite(incumbent.asOf) && incumbent.asOf !== asOf && (
        <p className="outlook-note">
          The incumbent estimate has an earlier cutoff. Same-time comparisons with it are
          unavailable.
        </p>
      )}
      {fallbackReason && (
        <p className="outlook-notice">
          <strong>{incumbent.available ? 'Incumbent fallback' : 'Fallback unavailable'}</strong> ·{' '}
          {outlookLabel(fallbackReason)}
        </p>
      )}
      {settlement.disagreesWithPosition && (
        <p className="outlook-note">
          The incumbent favors {incumbentSide} while the reference is on the {position.side} side.
        </p>
      )}
      {settlement.shadowDisagreesWithPosition && (
        <p className="outlook-note">
          V2 favors {shadowSide} while the reference is on the {position.side} side.
        </p>
      )}
      {settlement.sidesDisagree && (
        <p className="outlook-note">The settlement models favor different sides.</p>
      )}
      {(disagreement?.incumbent || disagreement?.shadow) && (
        <p className="outlook-note">
          The {horizonLabel(horizon.horizonSeconds)} BTC outlook points {horizon.direction}.{' '}
          {disagreement.incumbent && <>The incumbent favors settlement {incumbentSide}. </>}
          {disagreement.shadow && <>V2 favors settlement {shadowSide}.</>}
        </p>
      )}
      {Number.isFinite(shadow.observedSampleCount) && (
        <p className="outlook-note">
          Verified V2 final-minute slots · {shadow.observedSampleCount} observed ·{' '}
          {shadow.missingElapsedSampleCount} missing elapsed · {shadow.futureSampleCount} future
        </p>
      )}
      {shadow.status === 'unavailable' &&
        (settlement.referenceEvidenceReason || settlement.jointPathReason) && (
          <details className="outlook-details">
            <summary>V2 settlement limitations</summary>
            <ul className="outlook-list">
              {settlement.referenceEvidenceReason && (
                <li>{outlookLabel(settlement.referenceEvidenceReason)}</li>
              )}
              {settlement.jointPathReason && <li>{outlookLabel(settlement.jointPathReason)}</li>}
            </ul>
          </details>
        )}
    </section>
  );
};

export default SettlementComparison;
