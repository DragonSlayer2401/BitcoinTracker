import { useState } from 'react';
import { formatDateTime, formatPercent } from '@/utils/format.utils';
import StudyTable from '../../../components/StudyTable';
import { eventLabel } from '@/features/Forecasting/features/ContextualForecast/utils/contextDisplay.utils';
import { amount, decimal, points, signed, words } from '../utils/featureDisplay.utils';
import { Choice, Readings } from './FeatureReadings';

const dimensions = {
  periods: 'Chronological period',
  regimes: 'Market regime',
  volatility: 'Volatility regime',
};

const FeatureStability = ({ drift, names }) => {
  const [showAll, setShowAll] = useState(false);
  const features = drift?.features ?? [];
  if (!features.length) return <p>Waiting for recorded inputs and contributions.</p>;
  const ranked = features
    .filter(
      (row) =>
        showAll ||
        Number.isFinite(row.importance) ||
        Number.isFinite(row.previousImportance) ||
        row.selectionRate > 0,
    )
    .sort((left, right) => (right.importance ?? -1) - (left.importance ?? -1));
  return (
    <>
      <h4 className="h6">Contribution ranking and stability</h4>
      <p>
        Importance is the mean absolute log-odds contribution. Signed means show the direction. Each
        pair shows the earlier and later halves of recorded calls. Coefficients compare the last two
        fits. Selection counts all {drift.fits} available fits.
      </p>
      <label className="form-check">
        <input
          type="checkbox"
          className="form-check-input"
          checked={showAll}
          onChange={(event) => setShowAll(event.target.checked)}
        />
        Include inputs without measured importance or selection
      </label>
      {ranked.length ? (
        <StudyTable
          title="Feature stability"
          columns={[
            'Feature',
            'Importance',
            'Signed mean',
            'Selected',
            'Coefficient',
            'Mean input',
            'Std. deviation',
            'Missing',
            'UP correlation',
          ]}
          rowKeys={ranked.map(({ key }) => key)}
          rows={ranked.map((row) => [
            names.get(row.key) ?? words(row.key),
            decimal(row.previousImportance) + ' → ' + decimal(row.importance),
            signed(row.previousEffect) + ' → ' + signed(row.effect),
            formatPercent(row.selectionRate),
            decimal(row.previousCoefficient) + ' → ' + decimal(row.coefficient),
            decimal(row.previousMean) + ' → ' + decimal(row.mean),
            decimal(row.previousSd) + ' → ' + decimal(row.sd),
            formatPercent(row.previousMissing) + ' → ' + formatPercent(row.missing),
            decimal(row.previousAssociation) + ' → ' + decimal(row.association),
          ])}
        />
      ) : (
        <p>Insufficient evidence for an importance ranking.</p>
      )}
    </>
  );
};

const frequencies = (summary) => [
  summary.observed,
  summary.count,
  decimal(summary.effective),
  formatPercent(summary.upRate),
  formatPercent(summary.downRate),
  formatPercent(summary.baseline),
  points(summary.difference),
  summary.interval?.map((rate) => formatPercent(rate)).join(' to '),
];

const HistoricalRates = ({ research, names }) => {
  const [selected, setSelected] = useState('');
  const [dimension, setDimension] = useState('periods');
  const conditions = (research.conditions ?? []).map((row) => [row.name, row.name, row]);
  const features = Object.entries(research.effectiveness ?? {})
    .filter(([, row]) => row)
    .map(([key, row]) => [key, names.get(key) ?? words(key), row]);
  const options = [...conditions, ...features];
  if (!options.length) return <p>Insufficient evidence for historical effectiveness.</p>;
  const [key, , entry] = options.find(([id]) => id === selected) ?? options[0];
  const { heldOut, threshold, event } = entry;
  return (
    <>
      <h4 className="h6 mt-3">Historical relationships</h4>
      <div className="feature-fields">
        <Choice label="Condition or feature" options={options} value={key} onChange={setSelected} />
        <Choice
          label="Break down observations by"
          options={Object.entries(dimensions)}
          value={dimension}
          onChange={setDimension}
        />
      </div>
      <p>
        {features.some(([id]) => id === key) && Number.isFinite(threshold) && (
          <>Matched observations have a value above {decimal(threshold)}. </>
        )}
        The baseline includes all observations with a known input in each group. Approximate 95%
        Wilson intervals use an effective sample size based on two-hour UTC blocks. Nearby blocks
        may still be related.
      </p>
      <StudyTable
        title="Historical settlement rates"
        columns={[
          dimensions[dimension],
          'Observed',
          'Matched',
          'Effective',
          'UP',
          'DOWN',
          'Baseline UP',
          'UP difference',
          'UP interval',
        ]}
        rows={[
          ['Overall', ...frequencies(entry)],
          ...Object.entries(entry[dimension] ?? {}).map(([label, row]) => [
            words(label),
            ...frequencies(row),
          ]),
        ]}
      />
      {event && (
        <p>
          {eventLabel(event.name)} · {formatPercent(event.rate)} across {event.count} matched cases
          with a known outcome · baseline {formatPercent(event.baseline)}
        </p>
      )}
      {heldOut ? (
        <>
          <p>
            Held-out single-input predictions compared with the training UP rate ·{' '}
            {heldOut.assessment}
          </p>
          <Readings
            entries={[
              ['Scored', heldOut.count],
              ['Accuracy', formatPercent(heldOut.accuracy)],
              ['Brier loss', decimal(heldOut.brier)],
              ['Brier change', signed(heldOut.brierDelta)],
              ['Log loss', decimal(heldOut.logLoss)],
              ['Calibration error', formatPercent(heldOut.ece)],
            ]}
          />
        </>
      ) : (
        <p>Insufficient evidence for out-of-sample effectiveness.</p>
      )}
    </>
  );
};

const changes = (row) => [
  row.opportunities,
  row.count,
  points(row.accuracy),
  signed(row.brier),
  signed(row.logLoss),
  points(row.ece),
  points(row.coverage),
  points(row.upRate),
  formatPercent(row.disagreement),
  row.corrected,
  row.spoiled,
  amount(row.net),
  row.netCount,
];
const changeLabels = [
  'Eligible',
  'Paired',
  'Accuracy',
  'Brier',
  'Log loss',
  'Calibration error',
  'Coverage',
  'UP rate',
  'Disagreement',
  'Corrected',
  'Spoiled',
  'Paper net',
  'Paired fills',
];

const Contrasts = ({ title, comparisons }) => {
  const [family, setFamily] = useState('');
  const [dimension, setDimension] = useState('periods');
  if (!comparisons?.length) return null;
  const current = comparisons.find((row) => row.family === family) ?? comparisons[0];
  const groups = Object.entries(current[dimension] ?? {});
  return (
    <details>
      <summary>{title}</summary>
      <StudyTable
        title={title}
        columns={['Comparison', 'Assessment', ...changeLabels]}
        rows={comparisons.map((row) => [row.family, row.assessment, ...changes(row)])}
      />
      <div className="feature-fields">
        <Choice
          label="Inspect comparison"
          value={current.family}
          onChange={setFamily}
          options={comparisons.map((row) => [row.family, row.family])}
        />
        <Choice
          label="Group comparison by"
          value={dimension}
          onChange={setDimension}
          options={Object.entries(dimensions)}
        />
      </div>
      <p>
        Two-hour blocks with lower Brier loss · {current.better} · higher loss · {current.worse}.
        Test p-value · {decimal(current.p)} · adjusted threshold · {decimal(current.alpha)}.
        {current.brierInterval &&
          ' 95% block bootstrap interval for Brier change · ' +
            current.brierInterval.map(decimal).join(' to ')}
      </p>
      {groups.length ? (
        <StudyTable
          title={title + ' by group'}
          columns={[dimensions[dimension], ...changeLabels]}
          rows={groups.map(([label, row]) => [words(label), ...changes(row)])}
        />
      ) : (
        <p>Insufficient evidence for these groups.</p>
      )}
    </details>
  );
};

const FeatureEffectiveness = ({ registry, research, drift }) => {
  const names = new Map(registry?.rows?.map(({ key, name }) => [key, name]));
  return (
    <>
      <FeatureStability drift={drift} names={names} />
      <h4 className="h6 mt-3">Held-out research</h4>
      {research ? (
        <>
          <p>
            {research.eligible} eligible observations · {research.required} required for initial
            testing. Descriptive group differences can arise by chance. The offline study evaluates
            the available feature set for this schema and checkpoint separately from the published
            model.
          </p>
          <HistoricalRates research={research} names={names} />
          {research.folds?.length > 0 ? (
            <>
              <p>
                Changes compare the full research model with a fit omitting the named family or with
                a raw market baseline. Interaction tests compare the joint term plus both inputs
                with those inputs alone. Lower losses and higher accuracy favor the added evidence.
                Rate changes use percentage points (pp). Paper net is the mean dollar change for
                paired simulated fills.
              </p>
              <p>
                Evidence assessments use paired Brier sign tests on two-hour blocks with corrections
                for multiple comparisons and repeated reviews. Subgroups are descriptive.
              </p>
              <Contrasts title="Family ablations" comparisons={research.ablations} />
              <Contrasts title="Interaction tests" comparisons={research.interactions} />
              <details>
                <summary>Chronological validation splits</summary>
                <StudyTable
                  title="Chronological splits"
                  columns={[
                    'Fold',
                    'Stage',
                    'From',
                    'Through',
                    'Labels available by',
                    'Samples',
                    'Usable fold',
                  ]}
                  rows={research.folds.flatMap((fold, index) =>
                    Object.entries(fold.periods ?? {}).map(([stage, period]) => [
                      index + 1,
                      words(stage),
                      formatDateTime(period.first),
                      formatDateTime(period.last),
                      formatDateTime(period.availableAt),
                      period.count,
                      fold.usable ? 'Yes' : 'No',
                    ]),
                  )}
                />
              </details>
            </>
          ) : (
            <p>Insufficient evidence for matched ablation and interaction tests.</p>
          )}
        </>
      ) : (
        <p>No offline research results are available for this model.</p>
      )}
    </>
  );
};

export default FeatureEffectiveness;
