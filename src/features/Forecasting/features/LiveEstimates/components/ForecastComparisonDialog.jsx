import { useState } from 'react';
import { Button, Form, Modal } from 'react-bootstrap';
import ForecastOutlook from '../../../components/ForecastOutlook';
import useForecastComparison from '../hooks/useForecastComparison';

const ForecastComparisonDialog = ({ now, marketData, estimates, onHide }) => {
  const [frozen, setFrozen] = useState(null);
  const [recording, setRecording] = useState(false);
  const { record, writeStatus } = useForecastComparison({ now, marketData, estimates, recording });
  const displayed = frozen ?? record;
  return (
    <Modal
      show
      onHide={onHide}
      className="tracker-modal"
      size="lg"
      centered
      scrollable
      aria-labelledby="forecast-comparison-heading"
    >
      <Modal.Header closeButton>
        <Modal.Title as="h2" id="forecast-comparison-heading" className="h5">
          Forecast comparison
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {displayed ? (
          <ForecastOutlook
            snapshot={displayed.snapshot}
            monitoring={{ record: displayed }}
            mode={frozen ? 'frozen' : 'live'}
          />
        ) : (
          <p role="status">Waiting for the first dashboard observation.</p>
        )}
      </Modal.Body>
      <Modal.Footer className="justify-content-between">
        <div>
          <Form.Check
            id="record-forecast-snapshots"
            label="Save snapshots while open"
            checked={recording}
            onChange={(event) => setRecording(event.target.checked)}
          />
          {writeStatus && (
            <span className="small" role="status">
              {writeStatus}
            </span>
          )}
        </div>
        <div className="d-flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline-secondary"
            disabled={!displayed}
            onClick={() => setFrozen(frozen ? null : record)}
          >
            {frozen ? 'Resume live view' : 'Freeze snapshot'}
          </Button>
          <Button type="button" size="sm" variant="outline-secondary" onClick={onHide}>
            Close comparison
          </Button>
        </div>
      </Modal.Footer>
    </Modal>
  );
};

export default ForecastComparisonDialog;
