import { useState, useId } from 'react';
import { Button, Modal, Tab, Tabs } from 'react-bootstrap';
import { useDispatch } from 'react-redux';
import { refreshFeatureIntelligence } from '@/services/research/featureIntelligence/featureIntelligence.api';
import { useGetProbabilisticReportQuery } from '@/services/research/probabilistic/probabilistic.api';
import FeatureIntelligence from '../../FeatureIntelligence/components/FeatureIntelligence';
import StudyResults from './StudyResults';

const ModelResearch = () => {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState('performance');
  const dispatch = useDispatch();
  const showFeatures = section === 'features';
  const title = useId();
  const query = useGetProbabilisticReportQuery(undefined, {
    skip: !open || showFeatures,
    refetchOnMountOrArgChange: true,
  });
  return (
    <>
      <Button
        variant="outline-secondary"
        size="sm"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        Model research
      </Button>
      <Modal
        show={open}
        onHide={() => setOpen(false)}
        size={showFeatures ? 'xl' : 'lg'}
        scrollable
        centered
        aria-labelledby={title}
        className="tracker-modal forecast-journal-dialog"
      >
        <Modal.Header closeButton closeLabel="Close model research">
          <Modal.Title as="h2" className="h5" id={title}>
            Model research
          </Modal.Title>
        </Modal.Header>
        <Modal.Body className="model-research">
          <Tabs
            className="mb-3"
            id={title + '-sections'}
            activeKey={section}
            onSelect={setSection}
            transition={false}
            mountOnEnter
            unmountOnExit
          >
            <Tab eventKey="performance" title="Performance">
              {query.isError ? (
                <p role="alert">The latest evaluation is unavailable.</p>
              ) : query.currentData ? (
                <StudyResults report={query.currentData} />
              ) : (
                <p role="status">Loading model results…</p>
              )}
            </Tab>
            <Tab eventKey="features" title="Feature intelligence">
              <FeatureIntelligence />
            </Tab>
          </Tabs>
        </Modal.Body>
        <Modal.Footer>
          <Button
            variant="outline-secondary"
            disabled={!showFeatures && query.isFetching}
            onClick={showFeatures ? () => dispatch(refreshFeatureIntelligence()) : query.refetch}
          >
            Refresh results
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
};
export default ModelResearch;
