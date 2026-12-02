import { useEffect, useId, useState } from 'react';
import { Alert, Button, Form } from 'react-bootstrap';
import dynamic from 'next/dynamic';
import { readForecastSnapshots } from '@/services/research/forecastMonitor/forecastMonitor.client.service';

const ForecastOutlook = dynamic(() => import('./ForecastOutlook'));

export const SnapshotPage = ({ ticker, asOf }) => {
  const [cursors, setCursors] = useState([null]);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(null);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState(null);
  const id = useId();
  const before = cursors.at(-1);
  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setError(null);
    setSelected(0);
    readForecastSnapshots({ ticker, asOf, before, signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setPage(result);
      })
      .catch((readError) => {
        if (!controller.signal.aborted) setError(readError.message);
      });
    return () => controller.abort();
  }, [ticker, asOf, before, revision]);
  if (error)
    return (
      <Alert variant="warning">
        {error}{' '}
        <Button type="button" variant="link" size="sm" onClick={() => setRevision(revision + 1)}>
          Retry history
        </Button>
      </Alert>
    );
  if (!page) return <p role="status">Loading saved comparisons…</p>;
  const record = page.records[selected];
  return (
    <div>
      {!record ? (
        <p className="small" role="status">
          {asOf != null
            ? 'No V2 snapshot was saved for this contract at the exact fixed-call time.'
            : 'No V2 snapshots have been saved for this selection.'}
        </p>
      ) : (
        <>
          <Form.Label htmlFor={id}>Saved observation (UTC)</Form.Label>
          <Form.Select
            id={id}
            size="sm"
            value={selected}
            onChange={(event) => setSelected(Number(event.target.value))}
          >
            {page.records.map((item, index) => (
              <option key={`${item.streamId}-${item.ticker}-${item.asOf}`} value={index}>
                {new Date(item.asOf).toISOString()} · {item.ticker ?? 'No contract'} · Observer{' '}
                {item.streamId.slice(0, 8)}
              </option>
            ))}
          </Form.Select>
          <ForecastOutlook
            snapshot={record.snapshot}
            monitoring={{ record, totals: page.totals }}
            mode="history"
          />
        </>
      )}
      <div className="d-flex flex-wrap gap-2 mt-2">
        {cursors.length > 1 && (
          <Button
            type="button"
            size="sm"
            variant="outline-secondary"
            onClick={() => setCursors(cursors.slice(0, -1))}
          >
            Newer snapshots
          </Button>
        )}
        {page.nextCursor != null && (
          <Button
            type="button"
            size="sm"
            variant="outline-secondary"
            onClick={() => setCursors([...cursors, page.nextCursor])}
          >
            Older snapshots
          </Button>
        )}
      </div>
    </div>
  );
};

const ForecastSnapshotHistory = ({
  ticker = null,
  asOf = null,
  label = 'Saved V2 comparisons',
}) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <section className="my-2" aria-label={label}>
      <Button
        type="button"
        size="sm"
        variant="outline-secondary"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        {label}
      </Button>
      <div id={id} className={open ? 'mt-2' : undefined}>
        {open && <SnapshotPage key={`${ticker}-${asOf}`} ticker={ticker} asOf={asOf} />}
      </div>
    </section>
  );
};

export default ForecastSnapshotHistory;
