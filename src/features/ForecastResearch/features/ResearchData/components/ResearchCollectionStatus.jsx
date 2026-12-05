import { formatTime } from '@/utils/format.utils';
import useClock from '@/hooks/useClock';
import { COLLECTOR_HEALTH_POLICY } from '../../EvidenceCollection/utils/collectorHealth.utils';

export default function ResearchCollectionStatus({ collectorHealth }) {
  const clock = useClock();
  const now = clock ?? collectorHealth?.generatedAt;
  const collectors = (collectorHealth?.collectors ?? []).map((collector) => ({
    ...collector,
    status:
      ['running', 'starting'].includes(collector.status) &&
      now - collector.heartbeatAt > COLLECTOR_HEALTH_POLICY.staleAfterMs
        ? 'stale'
        : collector.status,
  }));
  const active = collectors.filter((collector) =>
    ['running', 'starting'].includes(collector.status),
  );
  const status = active.some((collector) => collector.status === 'running')
    ? 'running'
    : active.length
      ? 'starting'
      : (collectors[0]?.status ?? 'unknown');
  const labels = {
    running: 'Running',
    starting: 'Starting',
    stale: 'Heartbeat overdue',
    stopped: 'Stopped',
    error: 'Stopped after an error',
    unknown: 'Running status unknown',
  };
  const counts = collectorHealth?.counts;
  return (
    <>
      <h3 className="h6">Collection and storage</h3>
      <section aria-label="Collector health" className="border rounded p-3 mb-3 small">
        <h4 className="h6 mb-2">Persistent collector</h4>
        <p className="mb-2">
          <strong>{labels[status]}</strong>
          {active.length > 0 &&
            ` · ${active.length} active collector${active.length === 1 ? '' : 's'}`}
          {' · '}Last heartbeat:{' '}
          {collectorHealth?.lastHeartbeatAt
            ? formatTime(collectorHealth.lastHeartbeatAt)
            : 'not received'}
        </p>
        {status === 'unknown' && (
          <p className="text-secondary mb-2">No collector heartbeat has reached this archive.</p>
        )}
        {status === 'stale' && (
          <p className="text-secondary mb-2">
            No heartbeat arrived within 90 seconds. The collector may be stopped, disconnected, or
            unable to save health updates.
          </p>
        )}
        {collectorHealth?.needsRestart && (
          <p className="text-warning mb-2">
            A running collector is using an earlier version. Restart it to load the current chart
            recorder.
          </p>
        )}
        {collectors.length > 0 && (
          <div className="table-responsive">
            <table className="table table-sm align-middle mb-2">
              <caption className="small">
                Feed freshness is measured at each collector’s last heartbeat.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Collector</th>
                  <th scope="col">Code</th>
                  <th scope="col">Feeds at heartbeat</th>
                </tr>
              </thead>
              <tbody>
                {collectors.slice(0, 5).map((collector, index) => (
                  <tr key={`${collector.startedAt}-${index}`}>
                    <th scope="row">
                      {index + 1} · {labels[collector.status]}
                    </th>
                    <td>
                      {collector.isCurrentVersion ? 'Current' : 'Outdated'}
                      <br />
                      <small>{collector.codeVersion}</small>
                    </td>
                    <td>
                      {collector.progress?.failureMessage && (
                        <p className="text-warning mb-1">
                          Recording issue: {collector.progress.failureMessage}
                        </p>
                      )}
                      {collector.progress?.evidenceOverdue && (
                        <p className="text-warning mb-1">
                          No evidence saved for over 15 minutes despite fresh contract data. A
                          running heartbeat does not confirm successful recording.
                        </p>
                      )}
                      Coinbase trades: {collector.feeds.tradeAt?.status ?? 'unknown'} · Coinbase
                      candles: {collector.feeds.spotAt.status}
                      <br />
                      Contracts: {collector.feeds.marketAt.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {counts && (
          <p className="mb-2">
            Last 24 hours: {counts.forecasts} chart forecasts, {counts.projected} available
            settlement projections, and {counts.outcomes} verified official outcomes.
          </p>
        )}
      </section>
    </>
  );
}
