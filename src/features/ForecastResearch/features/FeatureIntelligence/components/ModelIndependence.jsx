import { useState } from 'react';
import { formatPercent } from '@/utils/format.utils';
import StudyTable from '../../../components/StudyTable';
import { decimal, words } from '../utils/featureDisplay.utils';
import { Choice } from './FeatureReadings';

const dimensions = {
  byRegime: 'Market regime',
  byConfidence: 'Confidence',
  byMaturity: 'Trend maturity',
  byCheckpoint: 'Opening checkpoint',
};

const summary = (pair) => [
  pair.shared,
  formatPercent(pair.agreement),
  formatPercent(pair.disagreement),
  pair.scored,
  pair.bothIncorrect,
  pair.corrected,
  pair.spoiled,
  formatPercent(
    pair.corrected + pair.spoiled > 0 ? pair.corrected / (pair.corrected + pair.spoiled) : null,
  ),
  decimal(pair.kappa),
  decimal(pair.correlation),
  formatPercent(pair.leftUpRate),
  formatPercent(pair.rightUpRate),
];
const headings = [
  'Shared',
  'Agree',
  'Disagree',
  'Settled',
  'Shared failures',
  'Corrected',
  'Spoiled',
  'Second accuracy on disputed rounds',
  'Cohen’s κ',
  'UP probability correlation',
  'First UP rate',
  'Second UP rate',
];

const ModelIndependence = ({ pairs }) => {
  const [pairId, setPairId] = useState('0');
  const [group, setGroup] = useState('byRegime');
  if (!pairs.some(({ shared }) => shared > 0))
    return <p>Insufficient evidence. Waiting for shared predictions.</p>;
  const current = pairs[pairId] ?? pairs[0];
  const groups = Object.entries(current[group] ?? {});
  return (
    <>
      <p>
        Agreement measures matching directions. Shared failures require a verified settlement. On
        disputed rounds the second model corrected the first model’s miss or spoiled its correct
        call. Agreement alone cannot establish which evidence each model used.
      </p>
      <StudyTable
        title="Agreement matrix"
        columns={['First model', 'Second model', ...headings]}
        rows={pairs.map((pair) => [pair.left, pair.right, ...summary(pair)])}
      />
      {!pairs.some(({ right }) => right === 'All three') && (
        <p>Insufficient evidence for three-model agreement.</p>
      )}
      <div className="feature-fields">
        <Choice
          label="Compare models"
          value={String(pairs.indexOf(current))}
          onChange={setPairId}
          options={pairs.map(({ left, right }, index) => [String(index), left + ' · ' + right])}
        />
        <Choice
          label="Group shared predictions by"
          value={group}
          onChange={setGroup}
          options={Object.entries(dimensions)}
        />
      </div>
      {groups.length ? (
        <StudyTable
          title="Agreement by condition"
          columns={[dimensions[group], ...headings]}
          rows={groups.map(([label, pair]) => [words(label), ...summary(pair)])}
        />
      ) : (
        <p>Insufficient evidence for this breakdown.</p>
      )}
      <p>
        The V2 technical rule supplies a direction only. Probability correlation requires both
        models to record probabilities. See Feature effectiveness for matched research with and
        without technical inputs.
      </p>
    </>
  );
};
export default ModelIndependence;
