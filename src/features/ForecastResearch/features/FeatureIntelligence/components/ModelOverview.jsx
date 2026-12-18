import { useState } from 'react';
import { formatDateTime, formatPercent } from '@/utils/format.utils';
import StudyTable from '../../../components/StudyTable';
import { MATERIAL_LOG_ODDS } from '../utils/featureThresholds.config';
import { groupLabel, words } from '../utils/featureDisplay.utils';
import { Choice, Readings } from './FeatureReadings';

const sensitivityDates = (period) =>
  formatDateTime(period.first) + ' – ' + formatDateTime(period.last);

const Sensitivity = ({ sensitivity, periods }) => {
  const [selected, setSelected] = useState('');
  const groups = periods[selected]?.sensitivity ?? sensitivity;
  return (
    <>
      <p>
        Each share uses absolute log-odds contributions. A group is dominant when its share reaches
        50%. A flip counts a change in direction when the group’s contribution is removed from the
        score. Groups can overlap.
      </p>
      {periods.length > 1 && (
        <Choice
          label="Sensitivity period"
          value={selected}
          onChange={setSelected}
          options={[
            ['', 'All reviewed calls'],
            ...periods.map((period, index) => [String(index), sensitivityDates(period)]),
          ]}
        />
      )}
      <StudyTable
        title="Sensitivity by feature group"
        columns={['Group', 'Calls', 'Mean share', 'Dominant', 'Flips', 'Flip rate']}
        rows={groups.map(({ family, count, meanShare, dominant, flips }) => [
          groupLabel(family),
          count,
          formatPercent(meanShare),
          dominant,
          flips,
          formatPercent(count > 0 ? flips / count : null),
        ])}
      />
    </>
  );
};

const Monitoring = ({ drift, sensitivity }) => (
  <>
    <h4 className="h6">Stability and sensitivity</h4>
    {drift?.warnings?.length > 0 && (
      <div className="alert alert-warning">
        <strong>Changes to review</strong>
        <ul className="mb-0">
          {drift.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      </div>
    )}
    {drift?.periods?.length ? (
      <StudyTable
        title="Changes between periods"
        columns={[
          'From',
          'Through',
          'Calls',
          'Scored',
          'Confidence',
          'Accuracy',
          'Calibration error',
          'Disagree with V2',
        ]}
        rows={drift.periods.map((period) => [
          formatDateTime(period.first),
          formatDateTime(period.last),
          period.count,
          period.scored,
          formatPercent(period.confidence),
          formatPercent(period.accuracy),
          formatPercent(period.ece),
          formatPercent(period.disagreement),
        ])}
      />
    ) : (
      <p>Insufficient evidence for a comparison over time.</p>
    )}
    {drift.periods?.some((period) => Object.keys(period.byRegime ?? {}).length) && (
      <details>
        <summary>Accuracy by period and market regime</summary>
        <StudyTable
          title="Regime stability"
          columns={['Period', 'Regime', 'Scored', 'Accuracy']}
          rows={drift.periods.flatMap((period) =>
            Object.entries(period.byRegime ?? {}).map(([regime, score]) => [
              sensitivityDates(period),
              words(regime),
              score.scored,
              formatPercent(score.accuracy),
            ]),
          )}
        />
      </details>
    )}
    {sensitivity?.length > 0 && (
      <Sensitivity sensitivity={sensitivity} periods={drift.periods ?? []} />
    )}
  </>
);

const ModelOverview = ({ model, counts, drift, sensitivity, observedAt, children }) => (
  <>
    <Readings
      entries={[
        ['Model', model.label],
        ['Version', model.version],
        ['Method', words(model.algorithm)],
        ['Training cutoff', formatDateTime(model.trainedAt)],
        ['Published', formatDateTime(model.publishedAt)],
        ['Training samples', model.training],
        ['Validation samples', model.validation],
        ['Eligible history', model.eligible],
        ['Calibration', words(model.calibration)],
        ['Verified accuracy', formatPercent(model.accuracy)],
        ['Verified calls', model.scored],
      ]}
    />
    {model.artifactId && <p>Artifact · {model.artifactId}</p>}
    {model.algorithm === 'rules' && <p>V2 uses a technical rule without a statistical fit.</p>}
    {!model.algorithm && (
      <p>
        {model.trainingMessage ??
          'Pending initial training. The available measurements have no fitted weights yet.'}
      </p>
    )}
    {counts && (
      <>
        <h4 className="h6">Feature use</h4>
        <p>
          Snapshot · {formatDateTime(observedAt)}. A material contribution has a magnitude of at
          least {MATERIAL_LOG_ODDS} in log odds.
        </p>
        <Readings
          entries={[
            ['Registered', counts.registered],
            ['Calculated', counts.calculated],
            ['Available', counts.available],
            ['Training eligible', counts.trainingEligible],
            ['Selected', counts.selected],
            ['Active at inference', counts.active],
            ['Material contribution', counts.material],
            ['Excluded', counts.excluded],
          ]}
        />
      </>
    )}
    {children}
    {drift && <Monitoring drift={drift} sensitivity={sensitivity} />}
  </>
);

export default ModelOverview;
