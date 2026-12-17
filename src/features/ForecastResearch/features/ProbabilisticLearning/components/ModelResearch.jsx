import { useState, useId } from 'react';
import { Button, Modal } from 'react-bootstrap';
import { useGetProbabilisticReportQuery } from '@/services/research/probabilistic/probabilistic.api';
import StudyResults from './StudyResults';

const ModelResearch = () => {
  const [open, setOpen] = useState(false);
  const title = useId();
  const query = useGetProbabilisticReportQuery(undefined, {
    skip: !open,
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
        size="lg"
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
          {query.isError ? (
            <p role="alert">The latest evaluation is unavailable.</p>
          ) : query.currentData ? (
            <StudyResults report={query.currentData} />
          ) : (
            <p role="status">Loading model results…</p>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="outline-secondary" disabled={query.isFetching} onClick={query.refetch}>
            Refresh results
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
};
export default ModelResearch;
