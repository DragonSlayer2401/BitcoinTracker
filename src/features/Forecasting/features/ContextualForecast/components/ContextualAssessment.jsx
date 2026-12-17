import { formatPercent, formatPrice } from '@/utils/format.utils';
import { contextWords } from '../utils/contextDisplay.utils';

const ContextualAssessment = ({ assessment, compact }) => {
  const {
    status,
    reason,
    probabilityRecovery,
    probabilityWin,
    sampleCount,
    remainingSeconds,
    objective,
    objectiveReached,
    probabilityReach,
    pathCount,
  } = assessment;
  return (
    <div className="chart-note">
      <strong>Experimental assessment · {contextWords(status)}</strong>
      {!compact && (
        <>
          {reason && <p className="mb-1">{contextWords(reason)}</p>}
          {Number.isFinite(remainingSeconds) && (
            <p className="mb-1">
              {Math.ceil(remainingSeconds)}s remaining
              {Number.isFinite(objective) && ' · objective ' + formatPrice(objective)}
              {objectiveReached && ' · already reached'}
              {!objectiveReached &&
                Number.isFinite(probabilityReach) &&
                ' · estimated chance of a touch during remaining full minutes ' +
                  formatPercent(probabilityReach)}
              {!objectiveReached &&
                Number.isFinite(probabilityReach) &&
                Number.isInteger(pathCount) &&
                ' across ' + pathCount + ' paths'}
            </p>
          )}
          <p>
            {Number.isFinite(probabilityRecovery)
              ? 'Estimated recovery probability ' + formatPercent(probabilityRecovery)
              : Number.isFinite(probabilityWin)
                ? 'Estimated settlement probability for the original side ' +
                  formatPercent(probabilityWin)
                : 'Recovery probability unavailable'}
            {Number.isInteger(sampleCount) && ' · ' + sampleCount + ' comparable outcomes'}
          </p>
        </>
      )}
    </div>
  );
};

export default ContextualAssessment;
