import { formatTime, formatPrice, formatPercent } from '@/utils/format.utils';
import { formatChartOverlayInterval } from '@/features/MarketData/features/PriceChart/utils/chartOverlaySelection.utils';
import {
  checkpointLabel,
  contributionLabel,
  contextWords,
  directionLabel,
  eventLabel,
  modelLabels,
  readContextAt,
} from '../utils/contextDisplay.utils';
import '../assets/contextualOpening.scss';

const probability = (estimate) =>
  Number.isFinite(estimate) ? formatPercent(estimate) : 'Unavailable';

const Signals = ({ heading, observations }) => (
  <>
    <strong>{heading}</strong>
    {observations?.length ? (
      <ul>
        {observations.map((text, index) => (
          <li key={index}>{contextWords(text)}</li>
        ))}
      </ul>
    ) : (
      <p>None recorded</p>
    )}
  </>
);

const DirectionalCase = ({ title, scenario }) => (
  <section>
    <h5>{title}</h5>
    {scenario ? (
      <>
        <p>{contextWords(scenario.scenario)}</p>
        <Signals heading="In favor" observations={scenario.supporting} />
        <Signals heading="Against" observations={scenario.contradicting} />
        <p>Objective · {formatPrice(scenario.objective)}</p>
        {scenario.requiredBreak && <p>{contextWords(scenario.requiredBreak)}</p>}
        <p>Invalidation · {formatPrice(scenario.invalidation)}</p>
        {scenario.condition && <p>{contextWords(scenario.condition)}</p>}
        {Number.isFinite(scenario.requiredVelocity) && (
          <p>Required move · {formatPrice(scenario.requiredVelocity)} per minute</p>
        )}
        <p>Historical settlement rate · {probability(scenario.probabilitySettlement)}</p>
        {Number.isFinite(scenario.probabilityReach) && (
          <p>
            Reached by expiry · {probability(scenario.probabilityReach)}
            {Number.isFinite(scenario.secondsToObjective) &&
              ' · ' + Math.round(scenario.secondsToObjective) + 's when reached'}
          </p>
        )}
        {Number.isFinite(scenario.probabilityInvalidatedFirst) && (
          <p>
            Invalidation level touched first · {probability(scenario.probabilityInvalidatedFirst)}
          </p>
        )}
        {Number.isFinite(scenario.secondsToInvalidation) && (
          <p>
            Time to invalidation level when reached · {Math.round(scenario.secondsToInvalidation)}s
          </p>
        )}
        {scenario.pathCount > 0 && (
          <p>
            {scenario.pathCount} observed paths · {scenario.ambiguous} with unclear touch order
          </p>
        )}
      </>
    ) : (
      <p>Insufficient evidence</p>
    )}
  </section>
);

const HistoricalEvidence = ({ analogs, consolidation }) => (
  <>
    <h5>Historical evidence</h5>
    <p>
      {Number.isInteger(analogs?.count)
        ? analogs.count + ' comparable rounds'
        : 'Historical matches unavailable'}
      {Number.isFinite(analogs?.effectiveCount) &&
        ' · effective sample of ' + analogs.effectiveCount.toFixed(1)}
    </p>
    {Number.isFinite(analogs?.probabilityUp) ? (
      <>
        <p>
          Historical UP rate · {formatPercent(analogs.probabilityUp)}
          {analogs.interval &&
            ' · approximate 95% interval ' +
              formatPercent(analogs.interval[0]) +
              ' to ' +
              formatPercent(analogs.interval[1])}
        </p>
        {analogs.settlementRange?.every(Number.isFinite) && (
          <p>
            Estimated closing average · {formatPrice(analogs.settlementRange[0])} to{' '}
            {formatPrice(analogs.settlementRange[1])} (10th–90th percentile)
          </p>
        )}
        <p>
          Continuation · {probability(analogs.probabilityContinuation)} · reversal ·{' '}
          {probability(analogs.probabilityReversal)} · structural break ·{' '}
          {probability(analogs.probabilityBreak)}
        </p>
        {Number.isFinite(analogs.patternUp) && (
          <p>
            Same pattern · {formatPercent(analogs.patternUp)} UP across {analogs.patternCount}{' '}
            matches
          </p>
        )}
        {Object.values(analogs.outcomes ?? {}).some((event) =>
          Number.isFinite(event.probability),
        ) && (
          <details>
            <summary>Observed event rates and sample sizes</summary>
            <ul>
              {Object.entries(analogs.outcomes).map(([name, event]) =>
                Number.isFinite(event.probability) ? (
                  <li key={name}>
                    {eventLabel(name)} · {formatPercent(event.probability)} across {event.count}{' '}
                    observations
                  </li>
                ) : null,
              )}
            </ul>
          </details>
        )}
      </>
    ) : (
      <p>Too few close matches to estimate a settlement rate.</p>
    )}
    <h5>Consolidation case</h5>
    {Object.values(consolidation ?? {}).some(Number.isFinite) ? (
      <p>
        Stayed in range · {probability(consolidation.probabilityRange)} · volatility fell ·{' '}
        {probability(consolidation.probabilityContraction)} · near the open at settlement ·{' '}
        {probability(consolidation.probabilityNearOpen)} · late expansion ·{' '}
        {probability(consolidation.probabilityLateExpansion)}
      </p>
    ) : (
      <p>Comparable range outcomes are unavailable.</p>
    )}
  </>
);

const ExperimentTable = ({ checkpoints, predictions }) => (
  <details>
    <summary>Experimental calls and timing</summary>
    <p>
      The combined model uses each checkpoint’s own cutoff. T is the scheduled open. The original
      prediction stays fixed.
    </p>
    {checkpoints.length > 0 && (
      <div className="table-responsive" tabIndex={0} role="region" aria-label="Checkpoint timing">
        <table aria-label="Combined model by checkpoint">
          <thead>
            <tr>
              {['Checkpoint', 'Cutoff', 'Issued', 'Call', 'UP estimate'].map((text) => (
                <th key={text} scope="col">
                  {text}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {checkpoints.map((row) => (
              <tr key={row.checkpoint}>
                <th scope="row">{checkpointLabel(row.checkpoint)}</th>
                <td>{formatTime(row.decisionAt)}</td>
                <td>{formatTime(row.issuedAt)}</td>
                <td>{row.direction ?? '—'}</td>
                <td>{formatPercent(row.probabilityUp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )}
    <h5>Models at the first checkpoint</h5>
    {Object.values(predictions ?? {}).some((row) => row?.direction) ? (
      <ul>
        {Object.entries(predictions).map(([name, row]) =>
          row?.direction ? (
            <li key={name}>
              {modelLabels[name] ?? name} · {row.direction} · UP {probability(row.probabilityUp)}
            </li>
          ) : null,
        )}
      </ul>
    ) : (
      <p>No experimental calls recorded yet.</p>
    )}
  </details>
);

const ContextualOpening = ({ record, now, compact }) => {
  const snapshot = readContextAt(record, now);
  if (!snapshot) return null;
  const { technical, hypotheses, analogs, predictions, checkpoint, decisionAt, issuedAt } =
    snapshot;
  const { trend, structure, movement, momentum, pressure, frames } = technical ?? {};
  const combined = predictions?.G;
  const summary = directionLabel(trend?.direction) + ' · ' + contextWords(trend?.stage);
  if (compact) return <p className="chart-note">Opening context · {summary}</p>;
  const predictedCase =
    combined?.direction === 'UP'
      ? hypotheses?.bullish
      : combined?.direction === 'DOWN'
        ? hypotheses?.bearish
        : null;
  const checkpoints = (record.contextualCheckpoints ?? []).filter(
    (row) =>
      row.decisionAt <= row.issuedAt && row.issuedAt <= now && row.issuedAt < snapshot.expiresAt,
  );
  return (
    <section className="contextual-opening" aria-label="Experimental opening context">
      <h4>Opening context · experimental</h4>
      <p>
        {checkpointLabel(checkpoint)} · cutoff {formatTime(decisionAt)} · issued{' '}
        {formatTime(issuedAt)} · {Math.ceil((snapshot.expiresAt - decisionAt) / 1000)}s to expiry
      </p>
      {snapshot.anchor?.eventAt && (
        <p>
          Coinbase {snapshot.anchor.construction === 'trade-history' ? 'trade' : 'minute close'} ·{' '}
          {formatTime(snapshot.anchor.eventAt)} · available{' '}
          {formatTime(snapshot.anchor.availableAt)}
        </p>
      )}
      <dl className="chart-metrics">
        <div>
          <dt>Trend lifecycle</dt>
          <dd>
            {summary}
            {trend?.mature && trend.stage !== 'mature' && ' · mature'}
          </dd>
        </div>
        <div>
          <dt>Market structure</dt>
          <dd>{contextWords(structure?.state)}</dd>
        </div>
        <div>
          <dt>Latest move</dt>
          <dd>{contextWords(movement)}</dd>
        </div>
        <div>
          <dt>Price at cutoff</dt>
          <dd>{formatPrice(snapshot.price)}</dd>
        </div>
        <div>
          <dt>Official target at cutoff</dt>
          <dd>{Number.isFinite(snapshot.target) ? formatPrice(snapshot.target) : 'Pending'}</dd>
        </div>
      </dl>
      {combined?.direction ? (
        <>
          <p>
            <strong>Combined model · {combined.direction}</strong> · estimated UP{' '}
            {probability(combined.probabilityUp)} · {contextWords(combined.calibrationStatus)} ·
            awaiting validation
          </p>
          {predictedCase?.scenario && (
            <p>Scenario for this direction · {contextWords(predictedCase.scenario)}</p>
          )}
          {combined.contributions?.length > 0 && (
            <details>
              <summary>What moved the combined model score</summary>
              <p>Largest effects before calibration, in log odds of UP.</p>
              <ul>
                {combined.contributions.map(({ feature, effect }) => (
                  <li key={feature}>
                    {contributionLabel(feature)} · {effect > 0 ? '+' : ''}
                    {effect.toFixed(3)}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      ) : (
        <p>Combined model · no prediction at this checkpoint.</p>
      )}
      <p>Both cases use the same observations. Related signals can overlap.</p>
      <div className="contextual-cases">
        <DirectionalCase title="Bullish case" scenario={hypotheses?.bullish} />
        <DirectionalCase title="Bearish case" scenario={hypotheses?.bearish} />
      </div>
      <HistoricalEvidence analogs={analogs} consolidation={hypotheses?.consolidation} />
      {Object.keys(predictions?.events ?? {}).length > 0 && (
        <details>
          <summary>Experimental market event probabilities</summary>
          <p>
            These estimates concern different events that can happen in the same round. Each
            baseline uses the smaller model for that event.
          </p>
          <ul>
            {Object.entries(predictions.events).map(([name, event]) => (
              <li key={name}>
                {eventLabel(name)} · {probability(event.probability)} · baseline{' '}
                {probability(event.baselineProbability)}
              </li>
            ))}
          </ul>
        </details>
      )}
      <details>
        <summary>Trend, momentum and timeframe evidence</summary>
        {Number.isFinite(trend?.durationSeconds) && (
          <p>
            Trend duration · {Math.round(trend.durationSeconds / 60)} min
            {Number.isFinite(trend.durationPercentile) &&
              ' · at least as long as ' +
                formatPercent(trend.durationPercentile) +
                ' of comparable trends'}
          </p>
        )}
        {Number.isFinite(trend?.impulseRatio) && (
          <p>
            Latest impulse · {formatPercent(trend.impulseRatio)} of the preceding impulse
            {Number.isFinite(trend.pullbackRatio) &&
              ' · last pullback retraced ' + formatPercent(trend.pullbackRatio)}
          </p>
        )}
        {Number.isInteger(trend?.successfulContinuations) && (
          <p>
            Continuation attempts · {trend.successfulContinuations} succeeded ·{' '}
            {trend.failedContinuations} failed
          </p>
        )}
        <p>
          Momentum · {contextWords(momentum?.state)} · pressure · {contextWords(pressure?.state)}
        </p>
        {momentum?.divergence && <p>Price progress diverged from momentum.</p>}
        {technical?.relationships?.conflict && (
          <p>
            The shorter timeframe opposes the larger trend
            {technical.relationships.correctionInsideTrend && ' and could be a correction'}.
          </p>
        )}
        {['support', 'resistance'].map((role) => {
          const boundary = technical?.[role];
          return (
            <p key={role}>
              {role === 'support' ? 'Support' : 'Resistance'} · {formatPrice(boundary?.level)} ·{' '}
              {contextWords(boundary?.state)}
              {Number.isInteger(boundary?.tests) && ' · tests ' + boundary.tests}
              {boundary?.breakout?.state && ' · breakout ' + contextWords(boundary.breakout.state)}
            </p>
          );
        })}
        <dl className="chart-metrics">
          {Object.entries(frames ?? {}).map(([seconds, frame]) => (
            <div key={seconds}>
              <dt>{formatChartOverlayInterval(Number(seconds))}</dt>
              <dd>
                {directionLabel(frame?.direction)} · {contextWords(frame?.stage)}
                {Number.isFinite(frame?.endAt) &&
                  ' · ' + frame.count + ' bars through ' + formatTime(frame.endAt)}
              </dd>
            </div>
          ))}
        </dl>
      </details>
      <ExperimentTable checkpoints={checkpoints} predictions={predictions} />
    </section>
  );
};

export default ContextualOpening;
