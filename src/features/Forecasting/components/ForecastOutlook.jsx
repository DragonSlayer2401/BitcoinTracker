import { useId, useState } from 'react';
import { formatCountdown, formatDateTime, formatPercent, formatPrice } from '@/utils/format.utils';
import {
  horizonLabel,
  intervalLabel,
  outlookLabel,
  signedPrice,
} from '../utils/outlookDisplay.utils';
import OutlookEvidence from './OutlookEvidence';
import OutlookMonitoring from './OutlookMonitoring';
import SettlementComparison from './SettlementComparison';
import '../assets/forecastOutlook.scss';

const modeLabels = {
  live: 'Live snapshot',
  frozen: 'Frozen snapshot',
  history: 'Historical snapshot',
};

const ReferencePosition = ({ position }) => {
  const { reference, target, cushion, side, remainingMs, reason } = position;
  return (
    <section aria-label="Reference and contract position" className="outlook-section">
      <h3>Reference and contract position</h3>
      <dl className="outlook-metrics">
        <div>
          <dt>Reference price</dt>
          <dd>{formatPrice(reference?.price)}</dd>
        </div>
        <div>
          <dt>Target</dt>
          <dd>{formatPrice(target)}</dd>
        </div>
        <div>
          <dt>Signed cushion</dt>
          <dd>{signedPrice(cushion)}</dd>
        </div>
        <div>
          <dt>Current side</dt>
          <dd>
            {side === 'UP' ? 'UP · at or above' : side === 'DOWN' ? 'DOWN · below' : 'Unavailable'}
          </dd>
        </div>
        <div>
          <dt>Time to close</dt>
          <dd>{Number.isFinite(remainingMs) ? formatCountdown(remainingMs) : 'Unavailable'}</dd>
        </div>
      </dl>
      <p className="outlook-note">
        {reference ? (
          <>
            {outlookLabel(reference.sourceId)} · Observed {formatDateTime(reference.eventAt)} ·
            Received {formatDateTime(reference.receivedAt)}
          </>
        ) : (
          'No eligible price reference at this cutoff.'
        )}
        {reason && <> · {outlookLabel(reason)}</>}
      </p>
    </section>
  );
};

const DirectionalOutlook = ({ horizons, selected, setHorizonSeconds, frames }) => {
  const selectId = useId();
  const frame = frames.find((item) => item.intervalSeconds === selected?.intervalSeconds);
  const probabilities = selected?.probabilities;
  return (
    <section className="outlook-section" aria-label="Independent BTC movement">
      <div className="outlook-section-heading">
        <h3>Independent BTC movement</h3>
        {selected && (
          <div className="outlook-horizon">
            <label htmlFor={selectId}>Horizon</label>
            <select
              id={selectId}
              value={selected.horizonSeconds}
              onChange={(event) => setHorizonSeconds(Number(event.target.value))}
            >
              {horizons.map((item) => (
                <option key={item.horizonSeconds} value={item.horizonSeconds}>
                  {horizonLabel(item.horizonSeconds)} · {outlookLabel(item.status)}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {selected ? (
        <>
          <p className="outlook-reading">
            <strong>
              {selected.status === 'issued'
                ? outlookLabel(selected.direction)
                : outlookLabel(selected.status)}
            </strong>
            <span>
              {selected.status === 'issued'
                ? 'Expected move from the reference price'
                : selected.reasons?.map(outlookLabel).join(' · ')}
            </span>
          </p>
          <dl className="outlook-metrics">
            <div>
              <dt>Mean displacement</dt>
              <dd>{signedPrice(selected.meanDisplacement)}</dd>
            </div>
            <div>
              <dt>Expected magnitude</dt>
              <dd>{formatPrice(selected.expectedMagnitude)}</dd>
            </div>
            <div>
              <dt>Central 80% displacement range</dt>
              <dd>{intervalLabel(selected.uncertainty, true)}</dd>
            </div>
          </dl>
          {probabilities ? (
            <dl className="outlook-metrics">
              <div>
                <dt>Move up</dt>
                <dd>{formatPercent(probabilities.up)}</dd>
              </div>
              <div>
                <dt>Exactly flat</dt>
                <dd>{formatPercent(probabilities.neutral)}</dd>
              </div>
              <div>
                <dt>Move down</dt>
                <dd>{formatPercent(probabilities.down)}</dd>
              </div>
            </dl>
          ) : (
            <p className="outlook-note">
              Movement probabilities unavailable
              {selected.probabilityReason ? ' · ' + outlookLabel(selected.probabilityReason) : ''}.
            </p>
          )}
          <dl className="outlook-metrics outlook-metadata">
            <div>
              <dt>Directional model</dt>
              <dd>{selected.modelId || 'No model supplied'}</dd>
            </div>
            <div>
              <dt>Probability calibration</dt>
              <dd>{outlookLabel(selected.calibrationStatus)}</dd>
            </div>
            {selected.sourceId && (
              <div>
                <dt>Direction reference</dt>
                <dd>{outlookLabel(selected.sourceId)}</dd>
              </div>
            )}
            {selected.estimateStatus && selected.status === 'issued' && (
              <div>
                <dt>Estimate status</dt>
                <dd>{outlookLabel(selected.estimateStatus)}</dd>
              </div>
            )}
            {selected.modelVersion && (
              <div>
                <dt>Model version</dt>
                <dd>{selected.modelVersion}</dd>
              </div>
            )}
          </dl>
          <OutlookEvidence frame={frame} horizon={selected} />
        </>
      ) : (
        <p className="outlook-note">No directional horizons were recorded.</p>
      )}
    </section>
  );
};

const ForecastOutlook = ({ snapshot, monitoring, mode = 'live' }) => {
  const [horizonSeconds, setHorizonSeconds] = useState(60);
  const issue = snapshot ?? monitoring?.record;
  const selected =
    snapshot?.horizons.find((horizon) => horizon.horizonSeconds === horizonSeconds) ??
    snapshot?.horizons[0];
  return (
    <div className="forecast-outlook">
      <div className="outlook-dateline">
        <strong>{modeLabels[mode]}</strong>
        <span>
          {issue?.ticker || 'No contract'} · {formatDateTime(issue?.asOf)}
        </span>
      </div>
      {snapshot ? (
        <>
          <ReferencePosition position={snapshot.position} />
          <DirectionalOutlook
            horizons={snapshot.horizons}
            selected={selected}
            setHorizonSeconds={setHorizonSeconds}
            frames={snapshot.frames}
          />
          <SettlementComparison
            settlement={snapshot.settlement}
            horizon={selected}
            position={snapshot.position}
            asOf={snapshot.asOf}
          />
        </>
      ) : (
        <p className="outlook-notice">
          No forecast was recorded for this observation
          {monitoring?.record?.errorCode ? ' · ' + outlookLabel(monitoring.record.errorCode) : ''}.
        </p>
      )}
      <OutlookMonitoring snapshot={snapshot} monitoring={monitoring} />
    </div>
  );
};

export default ForecastOutlook;
