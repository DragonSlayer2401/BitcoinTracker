import { useState } from 'react';
import { formatPercent } from '@/utils/format.utils';
import StudyTable from '../../../components/StudyTable';
import { predictionLabel, words } from '../utils/featureDisplay.utils';
import { Choice } from './FeatureReadings';

const dimensions = {
  byEvent: 'After issuance',
  byRegime: 'Market regime at issue',
  bySetup: 'Technical setup at issue',
  byConfidence: 'Confidence at issue',
  byContradiction: 'Contradictory evidence at issue',
};

const FailureAnalysis = ({ current, predictions, onInspect }) => {
  const [group, setGroup] = useState('byEvent');
  if (!current) return <p>Insufficient evidence. Waiting for verified settlements.</p>;
  const observations = Object.entries(current[group] ?? {}).sort(
    ([, a], [, b]) => b.failed - a.failed,
  );
  const rounds = new Map(predictions.map((prediction) => [prediction.id, prediction]));
  const examples = current.examples?.map((id) => rounds.get(id)).filter(Boolean);
  return (
    <>
      <Choice
        label="Group settlements by"
        value={group}
        onChange={setGroup}
        options={Object.entries(dimensions)}
      />
      <p>
        {current.failed} misses across {current.scored} verified predictions. Groups can overlap.
        Events after issuance describe the outcome and cannot explain what the model knew at the
        cutoff.
      </p>
      {observations.length ? (
        <StudyTable
          title="Failure frequency"
          columns={[dimensions[group], 'Settled', 'Misses', 'Correct', 'Miss rate']}
          rows={observations.map(([label, { scored, failed }]) => [
            words(label),
            scored,
            failed,
            scored - failed,
            formatPercent(scored ? failed / scored : null),
          ])}
        />
      ) : (
        <p>Insufficient evidence for this breakdown.</p>
      )}
      {examples?.length > 0 && (
        <>
          <h4 className="h6">Review a missed prediction</h4>
          <ul>
            {examples.map((prediction) => (
              <li key={prediction.id}>
                <button
                  type="button"
                  className="feature-link"
                  onClick={() => onInspect(prediction.id)}
                >
                  {predictionLabel(prediction)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
};
export default FailureAnalysis;
