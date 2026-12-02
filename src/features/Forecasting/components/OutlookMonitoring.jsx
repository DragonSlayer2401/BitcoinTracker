import { formatDateTime, formatPercent } from '@/utils/format.utils';
import { elapsedLabel, outlookLabel } from '../utils/outlookDisplay.utils';

const changeLabels = {
  initial: 'First observation',
  feed_status: 'Feed status',
  pivot_observed: 'New pivot',
  pattern_state: 'Pattern lifecycle',
  settlement_slots: 'Settlement slots',
  version: 'Version changed',
  horizon_status: 'Directional outlook',
  settlement_status: 'Settlement status',
  reference_side: 'Reference side',
  observation_error: 'Observation error',
};

const metricValue = (value) =>
  typeof value === 'string' || Number.isFinite(value) ? value : 'Unavailable';

const changeValue = (kind, value) => {
  if (Number.isFinite(value)) return value;
  if (typeof value !== 'string') return 'Unavailable';
  return kind === 'version' ? value : value.split(' / ').map(outlookLabel).join(' / ');
};

const MonitoringFields = ({ fields }) => (
  <dl className="outlook-metrics outlook-metadata">
    {Object.entries(fields ?? {}).flatMap(([key, value]) =>
      value !== null && typeof value === 'object' ? (
        Object.entries(value).map(([subkey, subvalue]) => (
          <div key={key + '.' + subkey}>
            <dt>
              {outlookLabel(key)} · {outlookLabel(subkey)}
            </dt>
            <dd>{metricValue(subvalue)}</dd>
          </div>
        ))
      ) : (
        <div key={key}>
          <dt>{outlookLabel(key)}</dt>
          <dd>{metricValue(value)}</dd>
        </div>
      ),
    )}
  </dl>
);

const Changes = ({ record }) => (
  <details className="outlook-details">
    <summary>Changes since the previous snapshot</summary>
    {record?.previousAsOf && (
      <p className="outlook-note">Compared with {formatDateTime(record.previousAsOf)}</p>
    )}
    {record?.changes?.length ? (
      <ul className="outlook-list">
        {record.changes.map((change) => (
          <li key={change.kind + ':' + change.subject}>
            <strong>{changeLabels[change.kind] ?? outlookLabel(change.kind)}</strong>
            {change.kind !== 'initial' && (
              <>
                {' · '}
                {change.kind === 'pivot_observed' || change.kind === 'pattern_state'
                  ? change.subject
                  : outlookLabel(change.subject)}
                <span className="outlook-note">
                  {' '}
                  {change.from == null ? '' : changeValue(change.kind, change.from) + ' → '}
                  {changeValue(change.kind, change.to)}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
    ) : (
      <p className="outlook-note">
        {record
          ? 'No recorded evidence change at this cutoff.'
          : 'No change record for this snapshot.'}
      </p>
    )}
    {record?.omittedChanges > 0 && (
      <p className="outlook-note">
        {record.omittedChanges} additional changes omitted from this record.
      </p>
    )}
  </details>
);

const coverageLabel = (issued, scheduled) =>
  issued + ' / ' + scheduled + (scheduled > 0 ? ' · ' + formatPercent(issued / scheduled) : '');

const OutlookMonitoring = ({ snapshot, monitoring }) => {
  const { record, totals } = monitoring ?? {};
  return (
    <section className="outlook-section" aria-label="Observation monitoring">
      <h3>Observation monitoring</h3>
      <Changes record={record} />
      <details className="outlook-details">
        <summary>Feed health and observation quality</summary>
        {snapshot?.feeds?.length ? (
          <ul className="outlook-list">
            {snapshot.feeds.map((feed) => (
              <li key={feed.sourceId}>
                <strong>{outlookLabel(feed.sourceId)}</strong> ·{' '}
                {feed.available ? 'Available price' : 'Unavailable price'}
                {feed.reason && ' · ' + outlookLabel(feed.reason)}
                <span className="outlook-note">
                  {' '}
                  · Source age {elapsedLabel(feed.sourceAgeMs)} · Receipt age{' '}
                  {elapsedLabel(feed.receiptAgeMs)}
                </span>
                {feed.transportStatus && (
                  <div>
                    Kalshi REST ·{' '}
                    {feed.transportStatus === 'unavailable'
                      ? 'Provider unavailable'
                      : outlookLabel(feed.transportStatus)}
                    {Number.isFinite(feed.transportObservedAt) && (
                      <span className="outlook-note">
                        {' '}
                        · Observed {formatDateTime(feed.transportObservedAt)}
                      </span>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="outlook-note">Feed health unavailable for this observation.</p>
        )}
        <MonitoringFields fields={snapshot?.quality} />
      </details>
      <details className="outlook-details">
        <summary>Versions, coverage and latency</summary>
        <dl className="outlook-metrics outlook-metadata">
          {snapshot?.coverage && (
            <div>
              <dt>Issued horizons at cutoff</dt>
              <dd>{coverageLabel(snapshot.coverage.issued, snapshot.coverage.scheduled)}</dd>
            </div>
          )}
          <div>
            <dt>Projection latency</dt>
            <dd>{elapsedLabel(record?.latencyMs)}</dd>
          </div>
          <div>
            <dt>End-to-end latency</dt>
            <dd>{elapsedLabel(record?.endToEndMs)}</dd>
          </div>
          <div>
            <dt>Observation error</dt>
            <dd>
              {record
                ? record.errorCode
                  ? outlookLabel(record.errorCode)
                  : 'None recorded'
                : 'Unavailable'}
            </dd>
          </div>
        </dl>
        <MonitoringFields fields={snapshot?.versions} />
        {totals && (
          <>
            <h4>Saved observations in this selection</h4>
            <dl className="outlook-metrics outlook-metadata">
              <div>
                <dt>Observations</dt>
                <dd>{totals.records}</dd>
              </div>
              <div>
                <dt>Errors</dt>
                <dd>{totals.errors}</dd>
              </div>
              <div>
                <dt>Issued horizons</dt>
                <dd>{coverageLabel(totals.issuedHorizons, totals.scheduledHorizons)}</dd>
              </div>
              <div>
                <dt>V2 settlement issued</dt>
                <dd>{totals.settlementIssued}</dd>
              </div>
              <div>
                <dt>Incumbent available</dt>
                <dd>{totals.incumbentAvailable}</dd>
              </div>
            </dl>
          </>
        )}
      </details>
    </section>
  );
};

export default OutlookMonitoring;
