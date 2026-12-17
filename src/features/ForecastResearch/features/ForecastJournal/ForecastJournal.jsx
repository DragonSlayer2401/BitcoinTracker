import { useEffect, useId, useRef, useState } from 'react';
import { Button, Modal } from 'react-bootstrap';
import { useGetForecastJournalQuery } from '@/services/research/forecastJournal.api';
import { formatRoundDate, formatRoundTimeRange } from '@/utils/format.utils';
import ResearchData from '../ResearchData/ResearchData';
import ModelResearch from '../ProbabilisticLearning/components/ModelResearch';
import { clearRetiredForecastStorage } from './clearRetiredForecastStorage';
import './assets/forecastJournal.scss';

const statusLabels = {
  correct: 'Right',
  incorrect: 'Wrong',
  pending: 'Pending',
};
const journalRefresh = {
  pollingInterval: 30_000,
  skipPollingIfUnfocused: true,
  refetchOnFocus: true,
};
const accuracyPercent = new Intl.NumberFormat('en-US', {
  style: 'percent',
  maximumFractionDigits: 1,
});

const Accuracy = ({ accuracy, hasError }) => (
  <span className="journal-accuracy">
    85¢ hit rate{' '}
    {accuracy ? (
      <>
        <strong>
          {accuracy.scored ? accuracyPercent.format(accuracy.correct / accuracy.scored) : 'N/A'}
        </strong>
        <span>
          {accuracy.scored
            ? `${accuracy.correct.toLocaleString()} of ${accuracy.scored.toLocaleString()} scored calls`
            : 'No scored calls'}
        </span>
        {hasError && <span>Last loaded</span>}
      </>
    ) : (
      <strong>{hasError ? 'Unavailable' : 'Loading…'}</strong>
    )}
  </span>
);

const ForecastJournal = () => {
  useEffect(clearRetiredForecastStorage, []);
  const titleId = useId();
  const bodyRef = useRef(null);
  const [isOpen, setIsOpen] = useState(false);
  const [cursors, setCursors] = useState([]);
  const before = cursors.at(-1);
  const latest = useGetForecastJournalQuery(undefined, journalRefresh);
  const history = useGetForecastJournalQuery(before, {
    ...journalRefresh,
    skip: !isOpen || before == null,
    refetchOnMountOrArgChange: true,
  });
  const page = before == null ? latest : history;
  const journal = page.currentData;
  const nextBefore = journal?.nextBefore;
  const newest = latest.currentData?.entries[0];
  const changePage = (nextCursors) => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    setCursors(nextCursors);
  };

  return (
    <section className="forecast-journal" aria-label="Forecast journal">
      <h2 className="section-title mb-0">Forecast journal</h2>
      <div className="journal-summary">
        <Accuracy accuracy={latest.currentData?.accuracy} hasError={latest.isError} />
        {newest && (
          <span className="journal-latest">
            Latest call <strong>{newest.prediction}</strong> · {statusLabels[newest.status]}
          </span>
        )}
      </div>
      <div className="journal-actions">
        <Button
          size="sm"
          variant="outline-secondary"
          aria-haspopup="dialog"
          onClick={() => {
            setCursors([]);
            setIsOpen(true);
          }}
        >
          View journal
        </Button>
        <ResearchData />
        <ModelResearch />
      </div>
      <Modal
        show={isOpen}
        onHide={() => setIsOpen(false)}
        centered
        scrollable
        className="tracker-modal forecast-journal-dialog"
        aria-labelledby={titleId}
      >
        <Modal.Header closeButton closeLabel="Close journal">
          <Modal.Title id={titleId} as="h2" className="h5">
            Forecast journal
          </Modal.Title>
        </Modal.Header>
        <Modal.Body ref={bodyRef}>
          <Accuracy accuracy={latest.currentData?.accuracy} hasError={latest.isError} />
          {page.isError && (
            <div className="journal-error" role="alert">
              {journal ? 'Could not refresh these rounds.' : 'Could not load these rounds.'}{' '}
              <Button
                size="sm"
                variant="outline-secondary"
                disabled={page.isFetching}
                onClick={page.refetch}
              >
                Retry
              </Button>
            </div>
          )}
          {journal ? (
            journal.entries.length ? (
              <table className="journal-rounds" aria-label="Saved round predictions">
                <thead>
                  <tr>
                    <th scope="col">Round (local time)</th>
                    <th scope="col">Call</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {journal.entries.map((entry) => (
                    <tr key={entry.startsAt}>
                      <th scope="row">
                        {formatRoundDate(entry.startsAt)}
                        <span>{formatRoundTimeRange(entry.startsAt, entry.expiresAt)}</span>
                      </th>
                      <td>{entry.prediction}</td>
                      <td className={'journal-result-' + entry.status}>
                        {statusLabels[entry.status]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p role="status">No eligible UP or DOWN calls yet.</p>
            )
          ) : (
            !page.isError && <p role="status">Loading rounds…</p>
          )}
        </Modal.Body>
        <Modal.Footer>
          <span className="journal-page" aria-live="polite">
            Page {cursors.length + 1}
          </span>
          <Button
            size="sm"
            variant="outline-secondary"
            disabled={!cursors.length}
            onClick={() => changePage(cursors.slice(0, -1))}
          >
            Newer rounds
          </Button>
          <Button
            size="sm"
            variant="outline-secondary"
            disabled={nextBefore == null}
            onClick={() => changePage([...cursors, nextBefore])}
          >
            Older rounds
          </Button>
        </Modal.Footer>
      </Modal>
    </section>
  );
};

export default ForecastJournal;
