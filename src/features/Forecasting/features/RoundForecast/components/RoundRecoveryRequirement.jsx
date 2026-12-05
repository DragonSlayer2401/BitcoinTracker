import { COINBASE_CLOSE_RISK } from '../utils/recoveryHistory.config';

const priceFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

const RoundRecoveryRequirement = ({
  requirement,
  side,
  live,
  closed,
  compact,
  settlementWarning,
}) => {
  if (
    requirement?.version !== COINBASE_CLOSE_RISK ||
    requirement.side !== side ||
    !['UP', 'DOWN'].includes(side) ||
    closed ||
    (!live && compact)
  )
    return null;
  const warning =
    live &&
    settlementWarning &&
    requirement.status === 'available' &&
    requirement.possibleWins === 0;
  const distance =
    Number.isFinite(requirement.currentPrice) && Number.isFinite(requirement.target)
      ? requirement.currentPrice - requirement.target
      : null;
  return (
    <div className="round-recovery-requirement" data-warning={warning}>
      <h4 aria-live="polite">
        {warning ? 'Recovery unlikely on Coinbase' : 'Coinbase recovery estimate'}
      </h4>
      {distance != null && (
        <p className="chart-note">
          Coinbase BTC-USD was {priceFormat.format(Math.abs(distance))}{' '}
          {distance < 0 ? 'below' : distance > 0 ? 'above' : 'from'} the Kalshi target of{' '}
          {priceFormat.format(requirement.target)}.
        </p>
      )}
      {requirement.status === 'available' ? (
        <p className="chart-note">
          In {requirement.possibleWins} of {requirement.sampleCount} comparable windows, the final
          Coinbase minute close could have favored the original {side} call.
        </p>
      ) : (
        <p className="chart-note">
          {distance == null
            ? 'Waiting for the verified target and a fresh Coinbase trade.'
            : 'Waiting for comparable Coinbase minute history.'}
        </p>
      )}
    </div>
  );
};

export default RoundRecoveryRequirement;
