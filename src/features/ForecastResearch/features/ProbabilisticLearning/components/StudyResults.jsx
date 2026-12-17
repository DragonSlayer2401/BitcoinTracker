import { formatDateTime } from '@/utils/format.utils';
import PromotionReview from './PromotionReview';
import ContextualResults, {
  ContextualWarnings,
} from '../../ContextualLearning/components/ContextualResults';
const percent = (value) => (Number.isFinite(value) ? (100 * value).toFixed(1) + '%' : '—');
const decimal = (value) => (Number.isFinite(value) ? value.toFixed(3) : '—');
const countLabel = (count, label) => count + ' ' + label + (count === 1 ? '' : 's');

const Scores = ({ scores, title }) => {
  const probabilities = scores.some((score) => Number.isFinite(score.brier));
  return (
    <div className="table-responsive" tabIndex={0} role="region" aria-label={title + ' table'}>
      <table className="journal-rounds" aria-label={title}>
        <thead>
          <tr>
            <th scope="col">Model or group</th>
            <th scope="col">Scored</th>
            <th scope="col">Accuracy</th>
            {probabilities && (
              <>
                <th scope="col">Brier</th>
                <th scope="col">Log loss</th>
                <th scope="col">Calibration error</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {scores.map(({ name, scored, accuracy, brier, logLoss, ece }) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{scored}</td>
              <td>{percent(accuracy)}</td>
              {probabilities && (
                <>
                  <td>{decimal(brier)}</td>
                  <td>{decimal(logLoss)}</td>
                  <td>{percent(ece)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const Calibration = ({ score }) => (
  <details>
    <summary>Calibration by predicted UP probability</summary>
    <p>
      Each point shows the observed UP rate. The diagonal represents perfect calibration. Small
      samples can be misleading.
    </p>
    <svg
      viewBox="0 0 240 132"
      width="100%"
      height="210"
      role="img"
      aria-label="Predicted versus observed UP probability"
    >
      <path
        d="M28 10 V110 H228 M28 110 L228 10"
        fill="none"
        stroke="currentColor"
        strokeOpacity=".55"
      />
      <g fill="currentColor" fontSize="8">
        <text x="0" y="13">
          100%
        </text>
        <text x="7" y="112">
          0%
        </text>
        <text x="28" y="123">
          0%
        </text>
        <text x="207" y="123">
          100%
        </text>
      </g>
      {score.calibration
        .filter((bin) => bin.scored)
        .map((bin) => (
          <circle
            key={bin.from}
            cx={28 + 200 * bin.meanProbability}
            cy={110 - 100 * bin.observedUp}
            r="3.5"
            fill="var(--tracker-green)"
          />
        ))}
    </svg>
    <ul>
      {score.calibration
        .filter((bin) => bin.scored)
        .map((bin) => (
          <li key={bin.from}>
            {percent(bin.meanProbability)} predicted · {percent(bin.observedUp)} observed in{' '}
            {countLabel(bin.scored, 'round')} · 95% Wilson interval {percent(bin.interval[0])} to{' '}
            {percent(bin.interval[1])}
          </li>
        ))}
    </ul>
  </details>
);

const Comparison = ({ metrics }) => (
  <>
    <p>
      {metrics.scheduled} scheduled · {metrics.valid} valid inputs · {metrics.skipped} skipped by
      both · {metrics.unresolved} unresolved
    </p>
    <p>
      V2 covered {percent(metrics.v2Coverage)} and V3 covered {percent(metrics.v3Coverage)}.{' '}
      {metrics.v2Only} V2 only · {metrics.v3Only} V3 only · {metrics.shared} shared
    </p>
    {metrics.v3Issued === 0 && metrics.v2.scored > 0 && (
      <p>
        V2 settlement accuracy · {percent(metrics.v2.accuracy)} across{' '}
        {countLabel(metrics.v2.scored, 'verified call')}. Waiting for the first V3 call.
      </p>
    )}
    {metrics.v3Issued > 0 && (
      <>
        <p>
          {countLabel(metrics.paired, 'settled pair')} ·{' '}
          {countLabel(metrics.disagreements, 'disagreement')} · {metrics.corrected} corrected ·{' '}
          {metrics.spoiled} spoiled
        </p>
        {metrics.accuracyGain.interval && (
          <p>
            Accuracy difference {percent(metrics.accuracyGain.estimate)} · 95% block bootstrap
            interval {percent(metrics.accuracyGain.interval[0])} to{' '}
            {percent(metrics.accuracyGain.interval[1])}
          </p>
        )}
        <Scores
          title="Prospective settlement scores"
          scores={Object.entries({
            'V2 shared': metrics.pairedV2,
            'V3 shared': metrics.pairedV3,
            'V3 new coverage': metrics.newCoverage,
            'V2 all': metrics.v2,
            'V3 all': metrics.v3,
            'Raw model': metrics.raw,
            'Platt fit': metrics.platt,
          }).map(([name, score]) => ({ name, ...score }))}
        />
        {metrics.v3.scored > 0 && (
          <>
            <Calibration score={metrics.v3} />
            {[
              ['Regime', metrics.byRegime],
              ['Chart pattern', metrics.byPattern],
              ['Confidence', metrics.byConfidence],
              ['UTC hour', metrics.byHour],
            ].map(([label, scores]) => (
              <details key={label}>
                <summary>{label} · V3 accuracy</summary>
                <Scores title={label} scores={scores} />
              </details>
            ))}
          </>
        )}
      </>
    )}
  </>
);

const HistoricalResults = ({ report }) => {
  const { validation, coin, prevalence, prospective } = report;
  if (!validation) return null;
  const beatsCoin =
    Number.isFinite(validation.brier) && Number.isFinite(coin?.brier)
      ? validation.brier < coin.brier
      : null;
  return (
    <details>
      <summary>Historical model · unvalidated</summary>
      <p>
        The reduced model used reconstructed history. Its predictions are excluded from the
        promotion review.
      </p>
      <h3 className="h6">Held-out historical rounds</h3>
      <p>
        {validation.correct} correct out of {validation.scored}. Lower Brier scores are better.
        {beatsCoin === false &&
          ' The model did not beat a constant 50% probability on Brier score.'}
      </p>
      <Scores
        title="Historical model benchmarks"
        scores={[
          { name: 'Reduced V3', ...validation },
          { name: 'Constant 50%', ...coin },
          { name: 'Training UP rate', ...prevalence },
        ]}
      />
      <h3 className="h6 mt-3">Live rounds with the reduced model</h3>
      {prospective?.v3Issued ? (
        <Comparison metrics={prospective} />
      ) : (
        <p>No live predictions recorded yet.</p>
      )}
    </details>
  );
};

const StudyResults = ({ report }) => {
  if (report.status === 'awaiting_recorder')
    return <p>The recorder hasn’t started V3 collection in this database.</p>;
  const { assessment, history, training, eligible, overall, candidate, recovery, drift } = report;
  const last = history.at(-1);
  const active = history.findLast((item) => item.effective_open <= report.asOf);
  const simulation = recovery.simulation;
  return (
    <>
      <h3 className="h6">
        Official settlement · {active?.action === 'promoted' ? 'V3 active' : 'V2 active'}
      </h3>
      <p>
        {countLabel(eligible, 'verified V3 example')} · First training review at{' '}
        {training?.required ?? 480}. Prior calls without V3 receipts · {report.legacy}
      </p>
      <p>
        {report.status === 'ready'
          ? 'A candidate has completed historical testing.'
          : training?.reason === 'insufficient_verified_history'
            ? 'Collecting frozen inputs and verified outcomes.'
            : (training?.reason?.replaceAll('_', ' ') ?? 'Collecting frozen inputs and outcomes.')}
      </p>
      <PromotionReview assessment={assessment} monitoring={last?.action === 'promoted'} />
      {report.contextual && <ContextualResults study={report.contextual} />}
      {report.pretraining && <HistoricalResults report={report.pretraining} />}
      {last && (
        <p>
          Latest transition · {last.action.replaceAll('_', ' ')} · effective{' '}
          {formatDateTime(last.effective_open)} · {last.reason}
        </p>
      )}
      {assessment && (
        <>
          <h3 className="h6">Frozen model · {last.artifact_id.slice(0, 12)}</h3>
          <p>
            Live results include settled predictions as soon as they are available. The review waits
            for mature pairs.
          </p>
          <Comparison metrics={candidate} />
        </>
      )}
      <details open={!assessment}>
        <summary>All scheduled rounds since collection began</summary>
        {report.pretraining?.prospective?.v3Issued > 0 && (
          <p>These totals include predictions from the reduced historical model.</p>
        )}
        <Comparison metrics={overall} />
      </details>
      {drift && (
        <p>
          Latest {drift.n} calls versus the preceding {drift.n} · Brier change{' '}
          {decimal(drift.brierChange)} · calibration error change {percent(drift.calibrationChange)}{' '}
          · mean probability shift {percent(drift.probabilityShift)}
        </p>
      )}
      {training?.validation && (
        <details>
          <summary>Latest offline walk-forward evaluation</summary>
          {training.benchmarkCheck && (
            <p>
              Historical comparison with simple baselines ·{' '}
              {training.benchmarkCheck.status === 'supported'
                ? 'Advantage supported'
                : training.benchmarkCheck.status === 'insufficient_history'
                  ? 'More history needed'
                  : 'No demonstrated advantage'}
              . Only new predictions count toward promotion.
            </p>
          )}
          <Scores
            title="Walk-forward scores"
            scores={Object.entries(training.validation).map(([name, score]) => ({
              name,
              ...score,
            }))}
          />
          <h3 className="h6 mt-3">Held-out permutation importance</h3>
          <p>Increase in Brier loss after shuffling each feature in the diagnostic model.</p>
          <ul>
            {training.importance.slice(0, 10).map((item) => (
              <li key={item.feature}>
                {item.feature.replaceAll('_', ' ')} · {decimal(item.brierIncrease)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {report.evaluations.length > 0 && (
        <details>
          <summary>Training and deployment history</summary>
          <ul>
            {report.evaluations.map((item) => (
              <li key={item.publishedAt}>
                {formatDateTime(item.publishedAt)} · {item.examples} examples · accuracy{' '}
                {percent(item.accuracy)} · Brier {decimal(item.brier)}
              </li>
            ))}
          </ul>
          {history.map((item) => (
            <p key={item.sequence}>
              {formatDateTime(item.recorded_at)} · {item.action.replaceAll('_', ' ')} ·{' '}
              {item.reason}
            </p>
          ))}
        </details>
      )}
      <h3 className="h6 mt-3">Recovery and simulated trades</h3>
      {recovery.latest?.direction && (
        <p>
          At {formatDateTime(recovery.latest.observedAt)} · {recovery.latest.direction} recovery ·{' '}
          {recovery.latest.status} · win estimate {percent(recovery.latest.probabilityWin)} ·{' '}
          {recovery.latest.sampleCount} comparable outcomes
        </p>
      )}
      {recovery.checkpoints.length > 0 ? (
        <>
          <p>Win probability by time remaining over the last {recovery.days} days</p>
          <Scores
            title="Recovery"
            scores={recovery.checkpoints.map((score) => ({
              name: score.seconds + ' seconds',
              ...score,
            }))}
          />
          {recovery.checkpoints.map((item) => (
            <p key={item.seconds}>
              {item.seconds}s · {item.alerts} warnings · {item.falseAlerts} false alarms ·{' '}
              {item.misses} missed losses
            </p>
          ))}
        </>
      ) : (
        <p>Waiting for settled recovery checkpoints.</p>
      )}
      <ContextualWarnings recovery={recovery} />
      <p>
        {simulation.eligible} eligible simulations · {simulation.filled} fills ·{' '}
        {simulation.unavailable} missing execution records · {simulation.settled} scored · net{' '}
        {Number.isFinite(simulation.netProfit)
          ? '$' + simulation.netProfit.toFixed(4)
          : 'unavailable'}
      </p>
      <p>
        Simulation uses recorded quotes. The journal’s 85¢ hit rate measures traded prices and does
        not guarantee a fill.
      </p>
    </>
  );
};
export default StudyResults;
