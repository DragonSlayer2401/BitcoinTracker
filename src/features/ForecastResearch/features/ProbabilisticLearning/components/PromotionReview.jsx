const points = (value) => (value * 100).toFixed(1) + ' percentage points';

const PromotionReview = ({ assessment, monitoring }) => {
  if (!assessment)
    return <p>Promotion review begins after a candidate starts its prospective trial.</p>;
  const {
    comparison,
    required,
    accumulated,
    minimumDays,
    statisticallySupported,
    promotionEligible,
  } = assessment;
  return (
    <section
      className="promotion-review"
      aria-label={monitoring ? 'Rollback review' : 'Promotion review'}
    >
      <h3 className="h6">{monitoring ? 'Rollback review' : 'Promotion review'}</h3>
      <p>
        {accumulated.toLocaleString()} mature pairs · Sequential review
        {Number.isFinite(required) && <> · Planning cap {required.toLocaleString()}</>}
      </p>
      {!monitoring && (
        <p>V3 can qualify before the cap. Each pair compares both models on the same round.</p>
      )}
      <dl>
        <div>
          <dt>{monitoring ? 'V2 advantage' : 'V3 advantage'}</dt>
          <dd>{Number.isFinite(comparison?.gain) ? points(comparison.gain) : 'Awaiting pairs'}</dd>
        </div>
        <div>
          <dt>Statistical evidence</dt>
          <dd>{statisticallySupported ? 'Advantage supported' : 'Preliminary'}</dd>
        </div>
        {Number.isFinite(minimumDays) && (
          <div>
            <dt>Days with comparisons</dt>
            <dd>
              {comparison?.days ?? 0} · Minimum {minimumDays}
            </dd>
          </div>
        )}
        {monitoring ? (
          <div>
            <dt>Rollback</dt>
            <dd>{assessment.action === 'rolled_back' ? 'Triggered' : 'Monitoring'}</dd>
          </div>
        ) : (
          <div>
            <dt>Promotion eligibility</dt>
            <dd>{promotionEligible ? 'Eligible' : 'Not eligible'}</dd>
          </div>
        )}
      </dl>
      <p>{assessment.reason}</p>
    </section>
  );
};
export default PromotionReview;
