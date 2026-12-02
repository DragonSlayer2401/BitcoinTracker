import { useState } from 'react';
import { Alert, Button, Modal } from 'react-bootstrap';
import ResearchCollectionStatus from './components/ResearchCollectionStatus';
import { useGetCollectorHealthQuery } from '@/services/research/collectorHealth.api';
import { COLLECTOR_HEALTH_POLICY } from '../EvidenceCollection/utils/collectorHealth.utils';
import { readResearchExport } from '@/services/research/research.client.service';

const ResearchData = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState(null);
  const [exportedCount, setExportedCount] = useState(null);
  const { data: collectorHealth, isError: hasHealthError } = useGetCollectorHealthQuery(undefined, {
    skip: !isOpen,
    pollingInterval: COLLECTOR_HEALTH_POLICY.heartbeatIntervalMs,
    refetchOnMountOrArgChange: true,
  });

  const exportEvidence = async () => {
    setIsExporting(true);
    setError(null);
    setExportedCount(null);
    try {
      const rows = await readResearchExport('chart');
      if (!rows.length) throw new Error('No records are available in this export yet.');
      const blob = new Blob([rows.map((row) => JSON.stringify(row)).join('\n') + '\n'], {
        type: 'application/x-ndjson',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'bitcoin-chart-' + new Date().toISOString().slice(0, 10) + '.jsonl';
      link.click();
      setExportedCount(rows.length);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) {
      setError(exportError.message);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <>
      <Button size="sm" variant="outline-secondary" onClick={() => setIsOpen(true)}>
        Research data
      </Button>
      <Modal
        show={isOpen}
        onHide={() => setIsOpen(false)}
        className="tracker-modal"
        centered
        scrollable
        size="lg"
        aria-labelledby="research-heading"
      >
        <Modal.Header closeButton>
          <Modal.Title id="research-heading" as="h2" className="h5">
            Research data
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <ResearchCollectionStatus collectorHealth={collectorHealth} />
          {exportedCount !== null && (
            <Alert variant="success" role="status" className="mt-3 mb-0">
              Exported {exportedCount.toLocaleString()} records.
            </Alert>
          )}
          {(error || hasHealthError) && (
            <Alert variant="warning" className="mt-3 mb-0">
              {error || 'Collector health could not be refreshed.'}{' '}
              <a href="/api/research/status" target="_blank" rel="noreferrer">
                Check archive access
              </a>
            </Alert>
          )}
        </Modal.Body>
        <Modal.Footer className="justify-content-start">
          <Button variant="primary" disabled={isExporting} onClick={exportEvidence}>
            Export chart records
          </Button>
          <Button variant="outline-secondary" onClick={() => setIsOpen(false)}>
            Close research data
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  );
};

export default ResearchData;
