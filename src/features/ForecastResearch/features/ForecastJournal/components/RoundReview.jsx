import { formatPrice, formatDateTime } from '@/utils/format.utils';

const classificationLabels = {
  'ordinary-mistake': 'Ordinary miss on settlement direction',
  'later-reversal': 'Later reversal',
  'possible-later-reversal': 'Possible later reversal',
  'exceptional-move': 'Exceptional market move',
  'data-failure': 'Data failure',
  'insufficient-evidence': 'Insufficient evidence',
  'correct-call': 'Correct opening call',
};
const warningLabels = {
  helpful: 'Warning before a losing settlement',
  'false-warning': 'False warning before a winning settlement',
  missed: 'Opposite settlement without a recorded warning',
  quiet: 'Matching settlement without a recorded warning',
  unknown: 'Warning coverage unknown',
  unresolved: 'Warning awaits settlement',
};
const shockPeriods = [
  ['beforeCall', 'Visible before the call'],
  ['afterCall', 'Arrived after the call'],
  ['straddlingCall', 'Spanned the call'],
  ['lateReceipt', 'Received late'],
];
const feedNames = {
  candlesAt: 'Coinbase candles',
  spotTickerAt: 'Coinbase trades',
  modelAt: 'Chart model',
  spotStructureAt: 'Coinbase chart history',
};

const PressureObservation = ({ title, move }) => (
  <p>
    <strong>{title}</strong> · Coinbase BTC-USD {move.description} ·{' '}
    {formatDateTime(move.availableAt)}. {move.moveBps.toFixed(1)} basis points in{' '}
    {(move.endAt - move.startAt) / 1000}s (threshold {move.thresholdBps.toFixed(1)}). Aggressive
    buys {move.buyBtc.toFixed(3)} BTC, sells {move.sellBtc.toFixed(3)} BTC.
    {move.largest && (
      <>
        {' '}
        Largest qualifying trade {move.largest.size} BTC at {formatDateTime(move.largest.time)}.
      </>
    )}
    {Number.isFinite(move.depth?.bidBtc) && Number.isFinite(move.depth?.askBtc) && (
      <>
        {' '}
        Depth within {move.depth.basisPoints} basis points at{' '}
        {formatDateTime(move.depth.receivedAt)} · {move.depth.bidBtc.toFixed(3)} BTC bid,{' '}
        {move.depth.askBtc.toFixed(3)} BTC offered.
      </>
    )}
  </p>
);

const RoundReview = ({ review }) => {
  const { analysis, anchor } = review;
  if (!analysis) return <p>Review pending.</p>;
  const { firstContrary, warning, shock } = analysis;
  const thresholdWinWithOppositeOutcome =
    review.status === 'correct' &&
    review.resultReason === 'price_threshold' &&
    review.outcome &&
    review.prediction !== review.outcome;
  return (
    <details className="journal-review">
      <summary>
        {thresholdWinWithOppositeOutcome
          ? `The ${review.prediction} call reached 85¢ and scored Right. The official outcome was ${review.outcome}.`
          : analysis.explanation}
      </summary>
      {thresholdWinWithOppositeOutcome && (
        <p>
          <strong>Official settlement review</strong> · {analysis.explanation}
        </p>
      )}
      {analysis.classifications?.length > 0 && (
        <p>
          {analysis.classifications
            .map((label) => classificationLabels[label] ?? label)
            .join(' · ')}
        </p>
      )}
      {review.issueStatus === 'issued' && (
        <dl>
          <dt>Original call</dt>
          <dd>
            {review.prediction} at {formatDateTime(review.issuedAt)} ·{' '}
            {review.modelVersion ?? 'Unknown version'}
          </dd>
          <dt>Selected rule</dt>
          <dd>
            {review.rule?.replaceAll('_', ' ') ?? 'Unknown'}
            {review.selectionEvidence && <> · {review.selectionEvidence}</>}
          </dd>
          <dt>Available at issue</dt>
          <dd>
            {review.sourceId ?? 'Unknown source'} · price cutoff {formatDateTime(review.cutoffAt)}
            {anchor?.price != null && (
              <>
                {' '}
                · {formatPrice(anchor.price)} observed {formatDateTime(anchor.eventAt)}, available{' '}
                {formatDateTime(anchor.availableAt)}
              </>
            )}
            {review.chartModelVersion && <> · chart model {review.chartModelVersion}</>}
            {review.observationCount != null && <> · {review.observationCount} observations</>}
            {review.lookbackMs > 0 && <> · {review.lookbackMs / 60000}m lookback</>}
          </dd>
          <dt>Supporting signals</dt>
          <dd>{review.supporting?.join(' · ') || 'None recorded'}</dd>
          <dt>Conflicting signals</dt>
          <dd>{review.conflicting?.join(' · ') || 'None recorded'}</dd>
          {review.dataQuality?.chartLimitations?.length > 0 && (
            <>
              <dt>Chart limitations</dt>
              <dd>
                {review.dataQuality.chartLimitations
                  .map((value) => value.replaceAll('_', ' '))
                  .join(' · ')}
              </dd>
            </>
          )}
        </dl>
      )}
      {review.issueStatus !== 'issued' && <p>Opening record · {review.issueStatus}</p>}
      {review.inputAvailability && (
        <p>
          <strong>Input receipts</strong> ·{' '}
          {Object.entries(feedNames)
            .filter(([key]) => Object.hasOwn(review.inputAvailability, key))
            .map(
              ([key, label]) =>
                label +
                ' ' +
                (review.inputAvailability[key]
                  ? formatDateTime(review.inputAvailability[key])
                  : 'unavailable'),
            )
            .join(' · ')}
        </p>
      )}
      {review.candidateCall && (
        <p>
          <strong>Recorded correction</strong> · {review.candidateCall.side} at{' '}
          {formatDateTime(review.candidateCall.issuedAt)} ·{' '}
          {review.candidateCall.rule?.replaceAll('_', ' ')} · {review.candidateCall.version}.
        </p>
      )}
      {review.observedSupport && (
        <p>
          Observed support for the projected UP call ·{' '}
          {review.observedSupport.accepted ? 'confirmed' : 'weak or missing'}.{' '}
          {review.observedSupport.closes
            ?.map((bar) => formatPrice(bar.close) + ' at ' + formatDateTime(bar.endAt))
            .join(' → ')}
        </p>
      )}
      {review.outcomeStatus === 'conflicting' && (
        <p>Official receipts conflict. Direction scoring awaits a verified outcome.</p>
      )}
      {review.outcomeStatus === 'unmatched' && (
        <p>The recorded contract could not be matched to a verified settlement.</p>
      )}
      {firstContrary && (
        <p>
          <strong>First contrary evidence</strong> · {formatDateTime(firstContrary.observedAt)} ·{' '}
          {firstContrary.reason}
        </p>
      )}
      {warning && (
        <p>
          <strong>{warningLabels[warning.status] ?? 'Warning pending'}</strong>
          {warning.issuedAt && (
            <>
              {' '}
              · {formatDateTime(warning.issuedAt)} · {Math.floor(warning.remainingMs / 60000)}m{' '}
              {Math.floor((warning.remainingMs % 60000) / 1000)}s remaining
            </>
          )}
        </p>
      )}
      {shock && (
        <>
          <p>
            <strong>Exceptional move evidence</strong> ·{' '}
            {shock.status === 'unknown'
              ? 'Unknown'
              : shock.status === 'detected'
                ? 'Detected'
                : 'None observed'}
            . {shock.checkedWindows ?? 0}/{shock.totalWindows ?? 0} round windows checked.
          </p>
          {shockPeriods.map(
            ([period, title]) =>
              shock[period] && (
                <PressureObservation key={period} title={title} move={shock[period]} />
              ),
          )}
        </>
      )}
    </details>
  );
};

export default RoundReview;
