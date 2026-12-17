import { useGetTrainingProgressQuery } from '@/services/research/probabilistic/probabilistic.api';
import { formatDateTime } from '@/utils/format.utils';
import '../assets/trainingProgress.scss';

const modelLabels = {
  collecting: 'Collecting outcomes',
  insufficient_data: 'More eligible outcomes needed',
  trained: 'Model trained',
  shadow: 'Experimental model available',
  promoted: 'V3 promoted',
  rejected: 'Candidate rejected',
  rolled_back: 'Rolled back to V2',
  awaiting_recorder: 'Waiting for the recorder',
};
const historicalLabels = {
  unavailable: 'Unavailable',
  insufficient_data: 'More historical data needed',
  experimental: 'Experimental model available',
  retired: 'Retired',
};
const recorderLabels = {
  observed: 'Recent activity',
  stale: 'Activity overdue',
  unknown: 'No activity confirmed',
};
const describe = (value) => value?.replaceAll('_', ' ');
const timestamp = (at, empty = 'None recorded') =>
  Number.isFinite(at) ? (
    <time dateTime={new Date(at).toISOString()}>{formatDateTime(at)}</time>
  ) : (
    empty
  );
const rate = (value) =>
  Number.isFinite(value) && value >= 0
    ? value.toLocaleString(undefined, { maximumSignificantDigits: 3 }) + ' eligible per day'
    : 'Not enough observations';

const ProgressDetails = ({ progress }) => {
  const { exclusions, recorder, pretraining } = progress;
  const reasons = Object.entries(exclusions ?? {}).filter(([, count]) => count > 0);
  const reached = progress.required > 0 && progress.eligible >= progress.required;
  const estimate = reached
    ? 'Threshold reached'
    : progress.ratePerDay > 0
      ? timestamp(progress.estimatedReadyAt, 'Estimate unavailable')
      : 'Waiting for a measurable collection rate';
  return (
    <>
      <dl className="training-readings">
        <div>
          <dt>Collection rate</dt>
          <dd>{rate(progress.ratePerDay)}</dd>
        </div>
        <div>
          <dt>Estimated training date</dt>
          <dd>{estimate}</dd>
        </div>
        <div>
          <dt>Last successful observation</dt>
          <dd>{timestamp(progress.lastSuccessfulAt)}</dd>
        </div>
        <div>
          <dt>Last training attempt</dt>
          <dd>{timestamp(progress.lastAttemptAt)}</dd>
        </div>
        <div>
          <dt>Last training review</dt>
          <dd>{timestamp(progress.lastReviewAt)}</dd>
        </div>
        <div>
          <dt>Next scheduled review</dt>
          <dd>{timestamp(progress.nextReviewAt, 'Not scheduled')}</dd>
        </div>
        <div>
          <dt>Last recorder activity</dt>
          <dd>{timestamp(recorder?.lastSeenAt)}</dd>
        </div>
        <div>
          <dt>First experimental prediction</dt>
          <dd>{timestamp(progress.firstShadowAt)}</dd>
        </div>
        {progress.lastFailureAt && (
          <div>
            <dt>Last training failure</dt>
            <dd>
              {timestamp(progress.lastFailureAt)}
              {progress.lastFailureReason && <> · {progress.lastFailureReason}</>}
            </dd>
          </div>
        )}
        {progress.retryAt && (
          <div>
            <dt>Retry scheduled</dt>
            <dd>{timestamp(progress.retryAt)}</dd>
          </div>
        )}
      </dl>
      {progress.stageReason && <p>{describe(progress.stageReason)}</p>}
      <h4>Training exclusions</h4>
      {reasons.length ? (
        <ul>
          {reasons.map(([reason, count]) => (
            <li key={reason}>
              {describe(reason)} · {count.toLocaleString()}
            </li>
          ))}
        </ul>
      ) : (
        <p>No exclusions reported.</p>
      )}
      {pretraining && (
        <>
          <h4>Reduced model from reconstructed history</h4>
          <p>
            {historicalLabels[pretraining.status] ?? 'Unknown'} · {pretraining.eligible} of{' '}
            {pretraining.required} examples
            {pretraining.publishedAt && <> · Published {timestamp(pretraining.publishedAt)}</>}
          </p>
          <p>
            Reconstructed examples stay separate from the live training count and promotion review.
          </p>
        </>
      )}
      <p className="training-note">
        The estimate uses observed collection. Reaching the training count does not promote V3.
      </p>
    </>
  );
};

const TrainingProgress = () => {
  const query = useGetTrainingProgressQuery(undefined, {
    pollingInterval: 60_000,
    skipPollingIfUnfocused: true,
    refetchOnFocus: true,
  });
  const progress = query.currentData;
  if (!progress)
    return (
      <p className="chart-note" role="status">
        {query.isError
          ? 'Training progress unavailable. Retrying automatically.'
          : 'Checking V3 training progress…'}
      </p>
    );
  const { eligible, required, status, recorder, pretraining } = progress;
  const measured = Number.isInteger(eligible) && required > 0 && Number.isFinite(progress.percent);
  const completion = measured ? Math.min(100, Math.max(0, progress.percent)) : null;
  const readiness = modelLabels[status] ?? 'Readiness unknown';
  const attention = Boolean(progress.retryAt) || recorder?.health === 'stale';
  return (
    <section className="training-progress" aria-label="V3 training progress">
      <div className="training-line">
        <h3>V3 training</h3>
        {measured && (
          <strong>
            {eligible.toLocaleString()} of {required.toLocaleString()} eligible ·{' '}
            {completion.toLocaleString(undefined, { maximumFractionDigits: 1 })}%
          </strong>
        )}
      </div>
      {measured && (
        <progress value={completion} max={100} aria-label="Eligible observations for V3 training" />
      )}
      {query.isError && (
        <p role="status">Refresh failed. Showing results from {timestamp(progress.asOf)}.</p>
      )}
      <div className="training-line">
        <span>{readiness}</span>
        <span data-attention={attention}>
          Recorder · {recorderLabels[recorder?.health] ?? 'Unknown'}
        </span>
      </div>
      {pretraining?.status === 'experimental' && (
        <p>
          Historical model · unvalidated.{' '}
          {!progress.firstShadowAt && 'Waiting for the first eligible prediction.'}
        </p>
      )}
      {progress.retryAt && (
        <p role="status">Training failed. Retry scheduled for {timestamp(progress.retryAt)}.</p>
      )}
      <details>
        <summary>Training schedule and exclusions</summary>
        <ProgressDetails progress={progress} />
      </details>
    </section>
  );
};
export default TrainingProgress;
