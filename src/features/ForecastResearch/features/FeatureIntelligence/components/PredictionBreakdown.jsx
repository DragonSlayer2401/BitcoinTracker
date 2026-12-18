import { useGetFeatureIntelligenceQuery } from '@/services/research/featureIntelligence/featureIntelligence.api';
import { formatDateTime, formatPercent } from '@/utils/format.utils';
import { eventLabel } from '@/features/Forecasting/features/ContextualForecast/utils/contextDisplay.utils';
import StudyTable from '../../../components/StudyTable';
import { MATERIAL_LOG_ODDS } from '../utils/featureThresholds.config';
import {
  amount,
  decimal,
  groupLabel,
  points,
  predictionLabel,
  reading,
  signed,
  words,
  yesNo,
} from '../utils/featureDisplay.utils';
import ContributionWaterfall from './ContributionWaterfall';
import { Choice, Readings, ReviewStatus } from './FeatureReadings';

const Contributors = ({ title, terms }) => (
  <section>
    <h4 className="h6">{title}</h4>
    {terms.length ? (
      <ol>
        {terms.slice(0, 5).map(({ label, effect }) => (
          <li key={label}>
            {label} · {signed(effect)}
          </li>
        ))}
      </ol>
    ) : (
      <p>None above the threshold.</p>
    )}
  </section>
);

const FittedTerms = ({ title, terms }) => (
  <StudyTable
    title={title}
    columns={[
      'Input',
      'Original',
      'Transformed',
      'Center',
      'Scale',
      'Standardized',
      'Coefficient',
      'Log odds',
    ]}
    rowKeys={terms.map(({ key, missingFlag }) => key + missingFlag)}
    rows={terms.map((term) => [
      term.label ?? words(term.key) + (term.missingFlag ? ' · missing flag' : ''),
      reading(term.value),
      decimal(term.transformed),
      decimal(term.center),
      decimal(term.scale),
      decimal(term.standardized),
      decimal(term.coefficient),
      signed(term.effect),
    ])}
  />
);

const EventEstimates = ({ events }) => (
  <details>
    <summary>Supplemental event estimates</summary>
    <p>
      These models estimate whether each event occurs. Positive contributions increase the event’s
      log odds. Inputs follow the event’s orientation. These estimates do not enter the settlement
      decision.
    </p>
    {events.map(({ name, base, ridge }) => (
      <details key={name}>
        <summary>
          {eventLabel(name)} · baseline {formatPercent(base.probability)} · contextual{' '}
          {formatPercent(ridge.probability)}
        </summary>
        {[
          ['Baseline', base],
          ['Contextual', ridge],
        ].map(([label, fit]) => (
          <section key={label}>
            <h5 className="h6">{label}</h5>
            <p>
              Intercept {decimal(fit.intercept)} · raw log odds {decimal(fit.score)} · raw
              probability {formatPercent(fit.rawProbability)} · calibration{' '}
              {words(fit.calibration.method)}
              {fit.calibration.method === 'platt' && (
                <>
                  {' '}
                  (slope {decimal(fit.calibration.slope)}, intercept{' '}
                  {decimal(fit.calibration.intercept)})
                </>
              )}{' '}
              · final probability {formatPercent(fit.probability)}
            </p>
            <FittedTerms
              title={eventLabel(name) + ' · ' + label + ' event contributions'}
              terms={fit.terms}
            />
          </section>
        ))}
      </details>
    ))}
  </details>
);

const Explanation = ({ explanation, rows }) => {
  const {
    method,
    baselineScore,
    baselineProbabilityUp,
    rawProbabilityUp,
    probabilityUp,
    calibration,
    score,
    sensitivity,
    intercept,
  } = explanation;
  const labels = new Map(rows.map(({ key, name }) => [key, name]));
  const terms = explanation.terms.map((term) => ({
    ...term,
    label: (labels.get(term.key) ?? words(term.key)) + (term.missingFlag ? ' · missing flag' : ''),
  }));
  const ranked = [...terms].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
  const negligible = ranked.filter(({ effect }) => Math.abs(effect) < MATERIAL_LOG_ODDS);
  return (
    <>
      <h4 className="h6">Settlement estimate</h4>
      <Readings
        entries={[
          ['Baseline UP', formatPercent(baselineProbabilityUp)],
          ['Raw UP', formatPercent(rawProbabilityUp)],
          ['Calibration', words(calibration?.method)],
          ['Final UP', formatPercent(probabilityUp)],
          ['Final DOWN', formatPercent(1 - probabilityUp)],
          ['Selected direction', explanation.direction],
          ['Model intercept', decimal(intercept)],
          ['Baseline log odds', decimal(baselineScore)],
          ['Raw log odds', decimal(score)],
          ...(calibration?.method === 'platt'
            ? [
                ['Platt slope', decimal(calibration.slope)],
                ['Platt intercept', decimal(calibration.intercept)],
              ]
            : []),
        ]}
      />
      <p>
        {method === 'logistic'
          ? 'Logistic regression assigns each standardized input its fitted coefficient times its value.'
          : 'Boosted trees add the change at each split along the observed path. The baseline includes the tree roots.'}{' '}
        These exact contributions add to the raw score in log odds. They describe the fitted
        estimate. They do not establish causality or add directly to the probability.
      </p>
      <div className="feature-fields">
        <Contributors
          title="Strongest bullish contributions"
          terms={ranked.filter(({ effect }) => effect >= MATERIAL_LOG_ODDS)}
        />
        <Contributors
          title="Strongest bearish contributions"
          terms={ranked.filter(({ effect }) => effect <= -MATERIAL_LOG_ODDS)}
        />
      </div>
      <details>
        <summary>
          Negligible contributions · {negligible.length} below {MATERIAL_LOG_ODDS} in magnitude
        </summary>
        <ul>
          {negligible.map(({ label, effect }) => (
            <li key={label}>
              {label} · {signed(effect)}
            </li>
          ))}
        </ul>
      </details>
      <ContributionWaterfall baseline={baselineScore} terms={terms} score={score} />
      <details>
        <summary>Original inputs, transformations and fitted terms</summary>
        <FittedTerms title="Fitted terms in model order" terms={terms} />
      </details>
      {sensitivity?.length > 0 && (
        <details>
          <summary>Probability sensitivity by group</summary>
          <p>
            Each estimate subtracts one group’s signed contribution before calibration and keeps the
            other terms fixed. Shares use absolute contribution magnitudes. Groups can overlap.
            These calculations do not retrain the model or simulate a different market.
          </p>
          <StudyTable
            title="Prediction sensitivity"
            columns={[
              'Group',
              'Share',
              'UP without group',
              'Change (percentage points)',
              'Direction changed',
            ]}
            rows={sensitivity.map((item) => [
              groupLabel(item.family),
              formatPercent(item.share),
              formatPercent(item.probabilityUp),
              points(
                Number.isFinite(item.probabilityUp) ? item.probabilityUp - probabilityUp : null,
              ),
              yesNo(item.flipped),
            ])}
          />
        </details>
      )}
    </>
  );
};

const OtherEvidence = ({ rows, contradictions }) => (
  <>
    <h4 className="h6 mt-3">Technical evidence before issuance</h4>
    <p>These observations are separate from fitted contributions.</p>
    {contradictions?.length ? (
      <>
        <strong>Contradictory observations</strong>
        <ul>
          {contradictions.map((observation) => (
            <li key={observation}>{observation}</li>
          ))}
        </ul>
      </>
    ) : (
      <p>No contradictory observations recorded.</p>
    )}
    {rows.length > 0 &&
      [
        ['Excluded observations', rows.filter((row) => row.available && !row.selected)],
        ['Unavailable observations', rows.filter((row) => !row.available)],
      ].map(([label, observations]) => (
        <details key={label}>
          <summary>
            {label} · {observations.length}
          </summary>
          {observations.length > 0 && (
            <StudyTable
              title={label}
              columns={['Observation', 'Value', 'Status', 'Reason']}
              rowKeys={observations.map(({ key }) => key)}
              rows={observations.map((row) => [
                row.name,
                reading(row.value),
                words(row.status),
                row.reason,
              ])}
            />
          )}
        </details>
      ))}
  </>
);

const SettlementReview = ({ review }) => (
  <>
    <h4 className="h6 mt-3">After issuance</h4>
    <Readings
      entries={[
        ['Verified settlement', review.outcome],
        ['Settlement difference', amount(review.difference)],
        ['Maximum favorable move', amount(review.favorable)],
        ['Maximum adverse move', amount(review.adverse)],
        ['Expected objective touched', yesNo(review.expected ?? review.objectiveReached)],
        ['Opposing objective touched', yesNo(review.opposing)],
        ['Invalidation level touched', yesNo(review.invalidated)],
        ['Side traded at 85¢', yesNo(review.hit85)],
      ]}
    />
    {review.events?.length > 0 && (
      <ul>
        {review.events.map((event) => (
          <li key={event}>{words(event)}</li>
        ))}
      </ul>
    )}
    <p>
      Excursions use complete subsequent Coinbase minutes. A touch does not establish a sustained
      break or the order of events. Later observations were unavailable at issuance. A trade at 85¢
      does not establish a fill.
    </p>
  </>
);

const PredictionEvidence = ({ prediction, model }) => {
  const query = useGetFeatureIntelligenceQuery({ id: prediction.id });
  return (
    <ReviewStatus query={query}>
      {({
        explanation,
        events,
        registry,
        review,
        issuedAt,
        decisionAt,
        artifactId,
        observedAt,
        regime,
        setup,
        contradictions,
      }) => (
        <>
          <Readings
            entries={[
              ['Version', model?.version],
              ['Model ID', prediction.modelId],
              ['Issued', formatDateTime(issuedAt)],
              ['Decision cutoff', formatDateTime(decisionAt)],
              ['Observed', formatDateTime(observedAt)],
              ['Original direction', prediction.direction],
              ['Settlement', prediction.outcome ?? 'Pending'],
              ['Regime', words(regime ?? review?.regime)],
              ['Setup', words(setup ?? review?.setup)],
            ]}
          />
          {artifactId && <p>Artifact · {artifactId}</p>}
          {explanation ? (
            <Explanation explanation={explanation} rows={registry?.rows ?? []} />
          ) : model?.algorithm === 'rules' ? (
            <p>
              V2 used a technical rule. It has no fitted probability or statistical contributions.
            </p>
          ) : (
            <p>
              Statistical attribution is unavailable for this call. Recorded UP probability ·{' '}
              {formatPercent(prediction.probabilityUp)}
            </p>
          )}
          {events?.length > 0 && <EventEstimates events={events} />}
          <OtherEvidence
            rows={registry?.rows ?? []}
            contradictions={explanation?.contradictions ?? contradictions ?? review?.contradictions}
          />
          {review && <SettlementReview review={review} />}
        </>
      )}
    </ReviewStatus>
  );
};

const PredictionBreakdown = ({ predictions, model, predictionId, onSelect }) => {
  if (!predictions.length) return <p>Waiting for eligible recorded calls.</p>;
  const current = predictions.find(({ id }) => id === predictionId) ?? predictions[0];
  return (
    <>
      <Choice
        label="Recorded prediction"
        value={current.id}
        onChange={onSelect}
        options={predictions.map((item) => [item.id, predictionLabel(item)])}
      />
      <PredictionEvidence prediction={current} model={model} />
    </>
  );
};

export default PredictionBreakdown;
