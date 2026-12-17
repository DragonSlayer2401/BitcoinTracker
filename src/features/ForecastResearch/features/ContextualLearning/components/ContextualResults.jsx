import { useState } from 'react';
import { formatDateTime, formatPercent } from '@/utils/format.utils';
import {
  checkpointLabel,
  contextWords,
  eventLabel,
  modelLabels,
} from '@/features/Forecasting/features/ContextualForecast/utils/contextDisplay.utils';
import { contextCheckpoints } from '../utils/contextModels.config';

const decimal = (value) => (Number.isFinite(value) ? value.toFixed(3) : '—');
const seconds = (value) => (Number.isFinite(value) ? (value / 1000).toFixed(1) + 's' : '—');
const money = (value) => (Number.isFinite(value) ? '$' + value.toFixed(4) : '—');

const StudyTable = ({ title, columns, rows }) => (
  <div className="table-responsive" tabIndex={0} role="region" aria-label={title + ' table'}>
    <table className="journal-rounds" aria-label={title}>
      <thead>
        <tr>
          {columns.map((heading) => (
            <th scope="col" key={heading}>
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, ...cells]) => (
          <tr key={label + '/' + cells[0]}>
            <th scope="row">{label}</th>
            {cells.map((value, index) => (
              <td key={columns[index + 1]}>{value ?? '—'}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

const scoreColumns = ['Scored', 'Coverage', 'Accuracy', 'Brier', 'Log loss'];
const scores = (score) => [
  score?.scored,
  formatPercent(score?.coverage),
  formatPercent(score?.accuracy),
  decimal(score?.brier),
  decimal(score?.logLoss),
];

export const ContextualWarnings = ({ recovery }) => {
  if (!recovery.contextualCheckpoints?.length) return null;
  return (
    <details>
      <summary>Experimental recovery and reversal warnings</summary>
      <p>
        Over {recovery.days} days, win estimates use rounds where both methods gave a probability.
        Warning counts include all observations. A false alarm is a warning on a winning call. A
        missed loss is a losing call without a warning.
      </p>
      <StudyTable
        title="Recovery comparisons"
        columns={[
          'Time left',
          'Method',
          'Observations',
          'Paired',
          'Brier',
          'Log loss',
          'Warnings',
          'False alarms',
          'Missed losses',
        ]}
        rows={recovery.contextualCheckpoints.flatMap((item) =>
          [
            ['Original', item.baseline],
            ['Contextual', item.contextual],
          ].map(([label, method]) => [
            item.seconds + 's',
            label,
            item.observations,
            method.scored,
            decimal(method.brier),
            decimal(method.logLoss),
            method.alerts,
            method.falseAlerts,
            method.misses,
          ]),
        )}
      />
    </details>
  );
};

const Comparison = ({ title, timing, comparisons }) => {
  const settled = Object.entries(comparisons ?? {}).filter(([, metrics]) => metrics.paired > 0);
  if (!settled.length) return <p>Waiting for common settled rounds.</p>;
  return (
    <>
      <p>
        {timing
          ? 'The comparison uses the combined model at each checkpoint against T-60.'
          : 'Each pair compares the first model with the second on shared predictions.'}{' '}
        Positive score changes favor the first entry. Corrected and spoiled calls count how often
        the first entry fixed a miss or lost a correct call. Agreement includes unresolved pairs.
      </p>
      <StudyTable
        title={title}
        columns={[
          timing ? 'Checkpoint' : 'Pair',
          'Shared',
          'Settled',
          'Agree',
          'Corrected',
          'Spoiled',
          'Accuracy gain',
          'Brier reduction',
          'Log loss reduction',
          'Net gain',
          'Net pairs',
          'Sequential test',
          ...(timing ? ['Delay'] : []),
        ]}
        rows={settled.map(([key, pair]) => [
          timing ? checkpointLabel(key) : key,
          pair.shared,
          pair.paired,
          formatPercent(pair.agreement),
          pair.corrected,
          pair.spoiled,
          formatPercent(pair.accuracyGain),
          decimal(pair.brierReduction),
          decimal(pair.logLossReduction),
          money(pair.netGain),
          pair.netPairs,
          pair.sequential
            ? pair.sequential.supported
              ? 'Supported'
              : 'Inconclusive'
            : 'Unavailable',
          ...(timing ? [seconds(pair.delayMs)] : []),
        ])}
      />
    </>
  );
};

const groupLabels = {
  byRegime: 'Market regime',
  byMaturity: 'Trend maturity',
  bySetup: 'Technical setup',
  byConflict: 'Conflicting evidence',
  byTransition: 'Structural transition',
  byVersion: 'Model version',
};

const GroupBreakdown = ({ models }) => {
  const [field, setField] = useState('byRegime');
  const groups = models.flatMap(([key, score]) =>
    Object.entries(score[field] ?? {})
      .filter(([, item]) => item.scored)
      .map(([name, item]) => [
        key,
        contextWords(name),
        item.scored,
        item.correct,
        formatPercent(item.accuracy),
        item.interval?.map((rate) => formatPercent(rate)).join(' to '),
      ]),
  );
  return (
    <details>
      <summary>Accuracy by market conditions and model version</summary>
      <label>
        Group scored calls by
        <select
          className="form-select form-select-sm mt-1"
          value={field}
          onChange={(event) => setField(event.target.value)}
        >
          {Object.entries(groupLabels).map(([name, label]) => (
            <option key={name} value={name}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {groups.length ? (
        <StudyTable
          title="Grouped contextual accuracy"
          columns={[
            'Model',
            groupLabels[field],
            'Scored',
            'Correct',
            'Accuracy',
            '95% Wilson interval',
          ]}
          rows={groups}
        />
      ) : (
        <p>Waiting for settled calls.</p>
      )}
    </details>
  );
};

const ContextualResults = ({ study }) => {
  const [selected, setSelected] = useState(contextCheckpoints[0]);
  const { performance, training } = study;
  const checkpoints = performance?.checkpoints;
  const current = checkpoints?.[selected];
  const models = Object.entries(current?.models ?? {});
  const readiness = training?.checkpoints?.[selected];
  return (
    <details>
      <summary>Contextual models and opening times · experimental</summary>
      <p>
        Only new calls count toward these scores. All contextual models remain experimental. Testing
        many models can produce apparent gains by chance.
      </p>
      {Number.isFinite(performance?.asOf) && (
        <p>Evaluated through {formatDateTime(performance.asOf)}</p>
      )}
      {performance?.testing && (
        <p>
          Sequential tests account for {performance.testing.familySize} planned comparisons and
          require at least {performance.testing.minimumDays} days. Results cannot promote a model.
        </p>
      )}
      <h3 className="h6">Combined model across checkpoints</h3>
      <p>
        T is the scheduled open. Lead time measures actual issuance in seconds before opening.
        Negative values indicate a call after opening.
      </p>
      <StudyTable
        title="Opening time experiments"
        columns={['Checkpoint', 'Scheduled', ...scoreColumns, 'Lead time']}
        rows={contextCheckpoints.map((key) => {
          const slot = checkpoints?.[key];
          const combined = slot?.models?.G;
          return [
            checkpointLabel(key),
            slot?.scheduled,
            ...scores(combined),
            seconds(combined?.leadMs),
          ];
        })}
      />
      <details>
        <summary>Matched opening times</summary>
        <Comparison title="Matched timing results" timing comparisons={performance?.timing} />
      </details>
      <label className="my-2">
        Compare models at
        <select
          className="form-select form-select-sm mt-1"
          value={selected}
          onChange={(event) => setSelected(event.target.value)}
        >
          {contextCheckpoints.map((key) => (
            <option key={key} value={key}>
              {checkpointLabel(key)}
            </option>
          ))}
        </select>
      </label>
      {Number.isInteger(readiness?.eligible) && (
        <p>
          {readiness.eligible} eligible training examples
          {Number.isInteger(readiness.reconstructed) &&
            ' including ' + readiness.reconstructed + ' reconstructed'}
          {Number.isInteger(readiness.required) && ' · minimum ' + readiness.required}
        </p>
      )}
      {current?.scheduled && models.length ? (
        <>
          <StudyTable
            title="Contextual settlement results"
            columns={['Model', 'Issued', ...scoreColumns, 'Calibration error', 'UP calls']}
            rows={models.map(([key, score]) => [
              modelLabels[key] ?? key,
              score.issued,
              ...scores(score),
              formatPercent(score.ece),
              formatPercent(score.upRate),
            ])}
          />
          <details>
            <summary>Matched model comparisons</summary>
            <Comparison title="Matched model results" comparisons={current.comparisons} />
          </details>
          <GroupBreakdown models={models} />
          {Object.keys(current.events ?? {}).length > 0 && (
            <details>
              <summary>Market event prediction scores</summary>
              <p>
                Lower Brier scores indicate smaller probability errors. Match counts can vary
                between estimators.
              </p>
              <StudyTable
                title="Market event predictions"
                columns={[
                  'Event',
                  'Eligible',
                  'Analog count',
                  'Analog Brier',
                  'Baseline count',
                  'Baseline Brier',
                  'Context count',
                  'Context Brier',
                ]}
                rows={Object.entries(current.events).map(([name, event]) => [
                  eventLabel(name),
                  event.eligible,
                  event.analog?.scored,
                  decimal(event.analog?.brier),
                  event.base?.scored,
                  decimal(event.base?.brier),
                  event.ridge?.scored,
                  decimal(event.ridge?.brier),
                ])}
              />
            </details>
          )}
          <details>
            <summary>Post-issuance trades and simulated returns</summary>
            <p>
              An 85¢ trade does not guarantee a fill. Entry and simulated net figures are means in
              dollars per contract, using available observations only.
            </p>
            <StudyTable
              title="Contextual trade evidence"
              columns={['Model', '85¢ rate', 'Observed', 'Entry', 'Entries', 'Net', 'Simulations']}
              rows={models.map(([key, score]) => [
                modelLabels[key] ?? key,
                formatPercent(score.hit85),
                score.hit85Count,
                money(score.entryPrice),
                score.entryCount,
                money(score.net),
                score.netCount,
              ])}
            />
          </details>
        </>
      ) : (
        <p>Waiting for prospective observations at this checkpoint.</p>
      )}
    </details>
  );
};

export default ContextualResults;
