import { formatDateTime } from '@/utils/format.utils';

const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
const scoreText = (score) =>
  score?.scored
    ? `${score.correct}/${score.scored} (${percent.format(score.accuracy)})`
    : 'No scored rounds';
const intervalText = (score) =>
  score?.interval?.length === 2
    ? score.interval.map((value) => percent.format(value)).join('–')
    : '—';

export const OfficialAccuracy = ({ score }) => (
  <span className="journal-accuracy">
    Official direction <strong>{scoreText(score)}</strong>
  </span>
);

const methodNames = [
  ['candidate', 'Correction'],
  ['live', 'Live model'],
  ['alwaysUp', 'Always UP'],
  ['alwaysDown', 'Always DOWN'],
];
const decisions = {
  collecting: 'Collecting fresh rounds',
  inconclusive: 'Inconclusive',
  eligible: 'Eligible for promotion',
  promoted: 'Promoted',
  rolled_back: 'Rolled back',
};

const CandidateResults = ({ trial }) => (
  <section aria-label="Prospective correction">
    <h3>Correction under test</h3>
    <p>
      The original diagnostic found that 2 of 11 UP calls chosen by the primary projected path
      settled UP. {trial.description}
    </p>
    <p>
      <strong>{decisions[trial.decision] ?? 'Collecting fresh rounds'}</strong> · Live version{' '}
      {trial.activeVersion}
    </p>
    <p>
      {trial.official?.scored
        ? `On ${trial.official.scored} fresh paired rounds the correction scored ${scoreText(trial.official.candidate)}, compared with ${scoreText(trial.official.live)} for the live model.`
        : 'No settled pairs yet to measure whether the correction helps.'}
    </p>
    <p>
      {formatDateTime(trial.startAt)} to {formatDateTime(trial.endAt)} (end exclusive).{' '}
      {trial.opened} of {trial.scheduled} scheduled rounds opened. {trial.missedLive} missing live
      calls · {trial.missedCandidate} missing corrections · {trial.unresolved} unresolved outcomes.
    </p>
    <details>
      <summary>Paired results and model history</summary>
      <p>
        Each column compares the four methods on the same rounds. The intervals describe sampling
        uncertainty. Consecutive rounds can move together.
      </p>
      <table className="journal-comparison" aria-label="Fresh paired results">
        <thead>
          <tr>
            <th scope="col">Call</th>
            <th scope="col">
              Official direction
              <br />
              95% interval
            </th>
            <th scope="col">
              85¢ journal score
              <br />
              95% interval
            </th>
          </tr>
        </thead>
        <tbody>
          {methodNames.map(([method, name]) => (
            <tr key={method}>
              <th scope="row">{name}</th>
              {[trial.official, trial.journal85c].map((target, i) => (
                <td key={i}>
                  {scoreText(target?.[method])}
                  <small>{intervalText(target?.[method])}</small>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        Official direction · {trial.official?.corrected ?? 0} wrong calls corrected,{' '}
        {trial.official?.spoiled ?? 0} right calls spoiled in {trial.official?.scored ?? 0} paired
        rounds.
      </p>
      <p>
        85¢ journal · {trial.journal85c?.corrected ?? 0} wrong calls corrected,{' '}
        {trial.journal85c?.spoiled ?? 0} right calls spoiled in {trial.journal85c?.scored ?? 0}{' '}
        paired rounds.
      </p>
      <p>
        Candidate version {trial.candidateVersion}. Promotion requires {trial.scheduled} scored
        pairs, more official wins than each baseline and the live model, and a one-sided paired test
        at p ≤ {trial.alpha?.toPrecision(2)}. Earliest decision {formatDateTime(trial.evaluateAt)}.
      </p>
      {trial.official?.pValue != null && (
        <p>
          Paired test on corrected and spoiled calls · p = {trial.official.pValue.toPrecision(3)}.
        </p>
      )}
      {trial.previousBlock && trial.previousBlock.block !== trial.block && (
        <p>
          Previous completed block {trial.previousBlock.block} ·{' '}
          {decisions[trial.previousBlock.decision]} ·{' '}
          {scoreText(trial.previousBlock.official.candidate)} for the correction,{' '}
          {scoreText(trial.previousBlock.official.live)} for the live model.
        </p>
      )}
      {trial.history?.length > 0 && (
        <ul>
          {trial.history.map((event, i) => (
            <li key={i}>
              {formatDateTime(event.effectiveOpen)} · {event.version} · {event.reason}
            </li>
          ))}
        </ul>
      )}
    </details>
  </section>
);

const JournalLearning = ({ learning }) => {
  const { official, warning, shock } = learning;
  return (
    <div className="journal-learning">
      <section aria-label="Official settlement performance">
        <h3>Opening calls at official settlement</h3>
        <p>
          <strong>{scoreText(official)}</strong>
          {official.scored > 0 && <> · 95% interval {intervalText(official)}</>}. Goal 75–80%.
        </p>
        <p>
          {learning.scheduled} completed scheduled rounds
          {learning.since != null && <> since {formatDateTime(learning.since)}</>}.{' '}
          {official.correct} confirmed correct across that schedule
          {learning.scheduled > 0 && (
            <> ({percent.format(official.correct / learning.scheduled)})</>
          )}
          . {learning.missing} without an eligible pre-open call · {learning.unresolved} without a
          verified outcome.
          {learning.awaitingReview > 0 && (
            <> {learning.awaitingReview} additional scheduled rounds await recorder review.</>
          )}
        </p>
      </section>
      {learning.candidate && <CandidateResults trial={learning.candidate} />}
      <details>
        <summary>Recurring misses and warnings</summary>
        {learning.recurring.length ? (
          <>
            <p>
              Rules with at least two official misses, grouped by original call and model version.
            </p>
            <ul>
              {learning.recurring.map((group) => (
                <li key={[group.modelVersion, group.rule, group.prediction].join('/')}>
                  {group.prediction} · {group.rule?.replaceAll('_', ' ') ?? 'Unknown rule'} ·{' '}
                  {group.scored - group.correct} misses in {group.scored} calls (
                  {group.modelVersion ?? 'unknown version'})
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p>No rule has two recorded misses yet.</p>
        )}
        <p>
          <strong>Warnings</strong> · {warning.helpful ?? 0} before losses ·{' '}
          {warning['false-warning'] ?? 0} before wins · {warning.missed ?? 0} losses without a
          warning · {warning.quiet ?? 0} quiet wins ·{' '}
          {(warning.unknown ?? 0) + (warning.unresolved ?? 0)} unknown or pending.
        </p>
        <p>
          <strong>Exceptional moves</strong> · {shock.detected ?? 0} detected ·{' '}
          {shock['none-observed'] ?? 0} monitored without a detection · {shock.unknown ?? 0}{' '}
          unknown.
        </p>
      </details>
    </div>
  );
};

export default JournalLearning;
