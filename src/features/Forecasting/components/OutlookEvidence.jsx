import { formatPrice } from '@/utils/format.utils';
import { horizonLabel, intervalLabel, outlookLabel } from '../utils/outlookDisplay.utils';

const evidenceNames = (items) =>
  items?.length ? items.map(outlookLabel).join(', ') : 'None recorded';

const HypothesisEvidence = ({ frame }) => (
  <>
    <h4>Supporting and conflicting evidence</h4>
    {frame.hypotheses?.length ? (
      <ul className="outlook-list">
        {frame.hypotheses.map((item) => (
          <li key={item.id}>
            <strong>
              {outlookLabel(
                frame.patterns?.find((pattern) => pattern.id === item.id)?.type ?? item.kind,
              )}
            </strong>
            {' · '}
            {outlookLabel(item.bias)} · {outlookLabel(item.status)}
            <div>Supporting · {evidenceNames(item.supporters)}</div>
            <div>Conflicting · {evidenceNames(item.contradictions)}</div>
            {item.alignment && (
              <div className="outlook-note">
                Momentum · {outlookLabel(item.alignment.momentum)} / Volume ·{' '}
                {outlookLabel(item.alignment.volume)} / Spot pressure ·{' '}
                {outlookLabel(item.alignment.spot)} / Futures pressure ·{' '}
                {outlookLabel(item.alignment.futures)}
              </div>
            )}
          </li>
        ))}
      </ul>
    ) : (
      <p className="outlook-note">No hypothesis with confirmation evidence at this cutoff.</p>
    )}
    {frame.cues?.length > 0 && (
      <ul className="outlook-list">
        {frame.cues.map((cue) => (
          <li key={cue.id}>
            <strong>{outlookLabel(cue.family)}</strong> · {outlookLabel(cue.key)} ·{' '}
            {outlookLabel(cue.direction)} · {outlookLabel(cue.quality)}
            {cue.effect && ' · ' + outlookLabel(cue.effect)}
          </li>
        ))}
      </ul>
    )}
    {frame.pressure && (
      <p className="outlook-note">
        {[
          ['Spot flow', frame.pressure.spotFlow],
          ['Spot book', frame.pressure.book],
          ['Absorption', frame.pressure.absorption],
          ['Futures flow', frame.pressure.futuresFlow],
          ['Cross-venue agreement', frame.pressure.agreement],
        ]
          .filter(([, reason]) => Boolean(reason))
          .map(([label, reason]) => label + ' · ' + outlookLabel(reason))
          .join(' / ')}
      </p>
    )}
    <p className="outlook-note">
      These observations describe chart confirmation. A probability contribution for each feature is
      unavailable.
    </p>
  </>
);

const StructureEvidence = ({ frame }) => (
  <>
    <h4>Levels and zones</h4>
    {frame.counts &&
      (frame.counts.pivots > frame.pivots.length || frame.counts.zones > frame.zones.length) && (
        <p className="outlook-note">
          Showing the latest {frame.pivots.length} of {frame.counts.pivots} pivots and{' '}
          {frame.zones.length} of {frame.counts.zones} zones.
        </p>
      )}
    {frame.pivots?.length || frame.zones?.length ? (
      <ul className="outlook-list">
        {frame.pivots?.map((pivot) => (
          <li key={pivot.id}>
            <strong>{outlookLabel(pivot.kind)} pivot</strong> · {formatPrice(pivot.price)} ·{' '}
            {outlookLabel(pivot.status)}
          </li>
        ))}
        {frame.zones?.map((zone) => (
          <li key={zone.id}>
            <strong>{outlookLabel(zone.side)}</strong> · {intervalLabel(zone)} ·{' '}
            {outlookLabel(zone.status)}
          </li>
        ))}
      </ul>
    ) : (
      <p className="outlook-note">No pivots or zones recorded.</p>
    )}
    <h4>Pattern lifecycle and objectives</h4>
    {frame.counts?.patterns > frame.patterns?.length && (
      <p className="outlook-note">
        Showing the latest {frame.patterns.length} of {frame.counts.patterns} patterns.
      </p>
    )}
    {frame.patterns?.length ? (
      <ul className="outlook-list">
        {frame.patterns.map((item) => (
          <li key={item.id}>
            <strong>{outlookLabel(item.type)}</strong> · {outlookLabel(item.state)} ·{' '}
            {outlookLabel(item.bias)}
            {item.transitionReason && ' · ' + outlookLabel(item.transitionReason)}
            {Number.isFinite(item.objectives?.bullish) && (
              <div>Bullish objective · {formatPrice(item.objectives.bullish)}</div>
            )}
            {Number.isFinite(item.objectives?.bearish) && (
              <div>Bearish objective · {formatPrice(item.objectives.bearish)}</div>
            )}
          </li>
        ))}
      </ul>
    ) : (
      <p className="outlook-note">No pattern objectives recorded.</p>
    )}
    <h4>Invalidation</h4>
    {frame.invalidations?.length ? (
      <ul className="outlook-list">
        {frame.invalidations.map((item) => (
          <li key={item.hypothesisId}>
            <strong>
              {outlookLabel(
                frame.patterns?.find((pattern) => pattern.id === item.hypothesisId)?.type ??
                  item.kind,
              )}
            </strong>{' '}
            · {outlookLabel(item.rule?.kind)} {item.rule?.comparison}{' '}
            {formatPrice(item.rule?.price)}
          </li>
        ))}
      </ul>
    ) : (
      <p className="outlook-note">No invalidation rule recorded.</p>
    )}
  </>
);

const OutlookEvidence = ({ frame, horizon }) => (
  <details className="outlook-details">
    <summary>Technical evidence and limitations</summary>
    {frame ? (
      <>
        <dl className="outlook-metrics outlook-metadata">
          <div>
            <dt>Chart timeframe</dt>
            <dd>{horizonLabel(frame.intervalSeconds)}</dd>
          </div>
          <div>
            <dt>Closed bars</dt>
            <dd>{frame.consecutiveBars ?? 'Unavailable'}</dd>
          </div>
          <div>
            <dt>Chart regime</dt>
            <dd>
              {outlookLabel(frame.regime?.direction)}
              {frame.regime?.descriptors?.length
                ? ' · ' + frame.regime.descriptors.map(outlookLabel).join(', ')
                : ''}
            </dd>
          </div>
          <div>
            <dt>Parent timeframe</dt>
            <dd>
              {frame.parent
                ? horizonLabel(frame.parent.higher?.intervalSeconds) +
                  ' · ' +
                  outlookLabel(frame.parent.alignment)
                : 'Unavailable'}
            </dd>
          </div>
        </dl>
        {(frame.reason || frame.regime?.reason) && (
          <p className="outlook-note">
            {[frame.reason, frame.regime?.reason].filter(Boolean).map(outlookLabel).join(' · ')}
          </p>
        )}
        <StructureEvidence frame={frame} />
        <HypothesisEvidence frame={frame} />
        {frame.indicators && (
          <details className="outlook-details">
            <summary>Indicator measurements</summary>
            <dl className="outlook-metrics outlook-metadata">
              {Object.entries(frame.indicators).map(([key, metric]) => (
                <div key={key}>
                  <dt>{outlookLabel(key)}</dt>
                  <dd>
                    {Number.isFinite(metric?.value)
                      ? Number(metric.value.toPrecision(5)) + (metric.unit ? ' ' + metric.unit : '')
                      : outlookLabel(metric?.reason)}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </>
    ) : (
      <p className="outlook-note">
        Chart evidence unavailable for the {horizonLabel(horizon.horizonSeconds)} outlook.
      </p>
    )}
    {horizon.sampleSupport && (
      <dl className="outlook-metrics outlook-metadata">
        <div>
          <dt>Training rows</dt>
          <dd>{horizon.sampleSupport.trainingRows ?? 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Confirmation rows</dt>
          <dd>{horizon.sampleSupport.confirmationRows ?? 'Unavailable'}</dd>
        </div>
        <div>
          <dt>Calibration rows</dt>
          <dd>{horizon.sampleSupport.calibrationRows ?? 'Unavailable'}</dd>
        </div>
      </dl>
    )}
    {horizon.uncertainty?.status === 'estimated' &&
      !Number.isFinite(horizon.uncertainty.empiricalCoverage) && (
        <p className="outlook-note">
          The displacement range has nominal 80% coverage. Its observed coverage is unmeasured.
        </p>
      )}
  </details>
);

export default OutlookEvidence;
