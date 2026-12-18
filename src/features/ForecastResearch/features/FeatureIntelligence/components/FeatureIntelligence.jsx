import { useRef, useState } from 'react';
import { useGetFeatureIntelligenceQuery } from '@/services/research/featureIntelligence/featureIntelligence.api';
import { formatDateTime } from '@/utils/format.utils';
import { modelName } from '../utils/featureDisplay.utils';
import { Choice, ReviewStatus } from './FeatureReadings';
import ModelOverview from './ModelOverview';
import ArchiveAudit from './ArchiveAudit';
import FeatureRegistry from './FeatureRegistry';
import PredictionBreakdown from './PredictionBreakdown';
import FeatureEffectiveness from './FeatureEffectiveness';
import ModelIndependence from './ModelIndependence';
import FailureAnalysis from './FailureAnalysis';
import '../assets/featureIntelligence.scss';

const views = {
  overview: 'Model overview',
  registry: 'Feature registry',
  prediction: 'Prediction breakdown',
  effectiveness: 'Feature effectiveness',
  independence: 'Model independence',
  failures: 'Failure analysis',
};

const ModelEvidence = ({ selectedModel, view, failure, predictionId, onSelect, onInspect }) => {
  const query = useGetFeatureIntelligenceQuery(
    { model: selectedModel.id },
    { refetchOnMountOrArgChange: true },
  );
  return (
    <ReviewStatus query={query}>
      {({
        model = selectedModel,
        observedAt,
        registry,
        research,
        drift,
        sensitivity,
        predictions = [],
        audit,
      }) => (
        <>
          {view === 'overview' && (
            <ModelOverview
              model={model}
              counts={registry?.counts ?? model.counts}
              drift={drift}
              sensitivity={sensitivity}
              observedAt={observedAt}
            >
              {audit && <ArchiveAudit audit={audit} registry={registry} />}
            </ModelOverview>
          )}
          {view === 'registry' && (
            <FeatureRegistry registry={registry} research={research} observedAt={observedAt} />
          )}
          {view === 'effectiveness' && (
            <FeatureEffectiveness registry={registry} research={research} drift={drift} />
          )}
          {view === 'prediction' && (
            <PredictionBreakdown
              predictions={predictions}
              model={model}
              predictionId={predictionId}
              onSelect={onSelect}
            />
          )}
          {view === 'failures' && (
            <FailureAnalysis current={failure} predictions={predictions} onInspect={onInspect} />
          )}
        </>
      )}
    </ReviewStatus>
  );
};

const EvidenceBrowser = ({ report }) => {
  const [view, setView] = useState('overview');
  const [modelId, setModelId] = useState('');
  const [predictionId, setPredictionId] = useState('');
  const heading = useRef(null);
  const { models = [], failures = [], independence = [] } = report;
  if (!report.asOf)
    return <p role="status">Feature intelligence is waiting for the first recorder review.</p>;
  const names = new Map(models.map((model) => [model.id, modelName(model)]));
  const selectedModel =
    models.find(({ id }) => id === modelId) ??
    models.find(({ artifactId }) => artifactId) ??
    models[0];
  return (
    <section className="feature-intelligence" aria-label="Feature intelligence">
      <div className="feature-views" role="group" aria-label="Research view">
        {Object.entries(views).map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-pressed={id === view}
            className="btn btn-sm btn-outline-secondary"
            onClick={() => setView(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="feature-caption">
        Reviewed {formatDateTime(report.asOf)} · A dash means the measurement is unavailable.
        {report.contextComparisonStart && (
          <>
            {' '}
            V3.1 issued-call comparisons cover the last 72 hours. Earlier breakdowns remain
            available.
          </>
        )}
      </p>
      {report.damaged > 0 && (
        <p role="alert">{report.damaged} damaged contextual records omitted.</p>
      )}
      <h3 ref={heading} tabIndex={-1}>
        {views[view]}
      </h3>
      {view !== 'independence' &&
        (selectedModel ? (
          <>
            <Choice
              label="Model and checkpoint"
              options={[...names]}
              value={selectedModel.id}
              onChange={setModelId}
            />
            <ModelEvidence
              key={selectedModel.id}
              selectedModel={selectedModel}
              view={view}
              failure={failures.find(({ modelId }) => modelId === selectedModel.id)}
              predictionId={predictionId}
              onSelect={setPredictionId}
              onInspect={(id) => {
                setPredictionId(id);
                setView('prediction');
                heading.current.focus();
              }}
            />
          </>
        ) : (
          <p>Waiting for model records.</p>
        ))}
      {view === 'independence' && <ModelIndependence pairs={independence} />}
    </section>
  );
};

const FeatureIntelligence = () => {
  const query = useGetFeatureIntelligenceQuery(undefined, { refetchOnMountOrArgChange: true });
  return (
    <ReviewStatus query={query}>{(report) => <EvidenceBrowser report={report} />}</ReviewStatus>
  );
};

export default FeatureIntelligence;
