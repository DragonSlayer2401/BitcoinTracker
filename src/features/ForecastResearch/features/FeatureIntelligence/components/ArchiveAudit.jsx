import { formatPercent } from '@/utils/format.utils';
import StudyTable from '../../../components/StudyTable';
import { decimal, signed, words } from '../utils/featureDisplay.utils';

const ArchiveAudit = ({ audit, registry }) => {
  if (!audit.refitExact) return <p>Historical fit could not be verified. {audit.reason}</p>;
  const names = new Map(registry.rows.map(({ key, name }) => [key, name]));
  const label = (key) => names.get(key) ?? words(key);
  const { test, training } = audit.stages;
  return (
    <details>
      <summary>
        Historical fit · {test.correct} correct in {test.scored} held-out rounds
      </summary>
      <p>
        The recorded fit reproduced exactly. The original chart reconstruction supplied{' '}
        {audit.keys.length} measurements. {audit.columns.length} columns reached logistic
        regression. The fit has no maximum column count. Ridge shrinks weights together.
      </p>
      <p>
        {audit.reviewed} archived rounds reviewed · {audit.eligible} eligible · {audit.purged}{' '}
        removed at split boundaries. The tail follows the held-out block and is outside its score.
        These are retrospective measurements. Only issued calls count toward verified live accuracy.
      </p>
      <ul>
        {Object.entries(audit.exclusions).map(([reason, count]) => (
          <li key={reason}>
            {words(reason)} · {count}
          </li>
        ))}
      </ul>
      <StudyTable
        title="Historical model by stage"
        columns={[
          'Stage',
          'Scored',
          'Actual UP',
          'Called UP',
          'Correct',
          'Accuracy',
          'Brier',
          'Log loss',
          'Calibration error',
          'Mean UP',
          'Min UP',
          'Median UP',
          'Max UP',
        ]}
        rows={Object.entries(audit.stages).map(([stage, row]) => [
          words(stage),
          row.scored,
          row.actualUp,
          row.predictedUp,
          row.correct,
          formatPercent(row.accuracy),
          decimal(row.brier),
          decimal(row.logLoss),
          formatPercent(row.ece),
          formatPercent(row.mean),
          formatPercent(row.min),
          formatPercent(row.median),
          formatPercent(row.max),
        ])}
      />
      <p>
        Intercept · {signed(audit.intercept)} · ridge penalty · {decimal(audit.policy.ridge)}.
        Selection Brier loss · {decimal(audit.selectionBrier.raw)} raw ·{' '}
        {decimal(audit.selectionBrier.platt)} with Platt calibration. Fitted calibration ·{' '}
        {words(audit.calibrationMethod)}.
      </p>
      <p>
        Mean signed and absolute contributions use the held-out block in log odds. Permutation
        change measures raw Brier loss after shifting a feature within that block. A positive value
        means the shift increased loss.
      </p>
      <StudyTable
        title="Historical fitted columns"
        columns={[
          'Input',
          'Center',
          'Scale',
          'Coefficient',
          'Mean signed',
          'Mean absolute',
          'Permutation change',
          'Training UP correlation',
          'Test UP correlation',
        ]}
        rows={audit.effects.map((item) => [
          label(item.key) + (item.missingFlag ? ' · missing flag' : ''),
          decimal(item.center),
          decimal(item.scale),
          signed(item.coefficient),
          signed(item.meanSigned),
          decimal(item.meanAbsolute),
          signed(audit.rawPermutation.find(({ feature }) => feature === item.key)?.brierIncrease),
          decimal(training.association[item.key]),
          decimal(test.association[item.key]),
        ])}
      />
      <StudyTable
        title="Training correlations"
        columns={['First feature', 'Second feature', 'Paired', 'Correlation']}
        rows={audit.correlations.strongest.map(({ left, right, n, r }) => [
          label(left),
          label(right),
          n,
          decimal(r),
        ])}
      />
    </details>
  );
};
export default ArchiveAudit;
