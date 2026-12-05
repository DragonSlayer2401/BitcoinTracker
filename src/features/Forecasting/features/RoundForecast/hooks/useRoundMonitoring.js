import {
  observeCurrentRound,
  readRoundAssessment,
} from '@/services/research/roundMonitoring/roundMonitoring.client.service';
import { getOpeningRound } from '../utils/roundSchedule.utils';
import useRoundRequest from './useRoundRequest';

const latest = (first, second) => {
  if (!second) return first;
  if (!first) return second;
  if (first.observedAt !== second.observedAt)
    return first.observedAt > second.observedAt ? first : second;
  return first.issuedAt >= second.issuedAt ? first : second;
};

const isIssuedByReceipt = (assessment, receivedAt) => assessment.issuedAt <= receivedAt;

const useRoundMonitoring = (now, selectedStart) => {
  const active = getOpeningRound(now);
  const startsAt = selectedStart ?? active?.startsAt;
  const observation = useRoundRequest(
    active?.startsAt,
    Math.floor(now / 2000),
    observeCurrentRound,
    latest,
    isIssuedByReceipt,
  );
  const read = useRoundRequest(
    startsAt,
    Math.floor(now / 10_000),
    readRoundAssessment,
    latest,
    isIssuedByReceipt,
  );
  const current = startsAt === active?.startsAt ? observation : null;
  const assessment = latest(current?.record, read?.record);
  const refreshFailed = Boolean(current?.failed || read?.failed);
  return {
    assessment,
    receivedAt: Math.max(current?.receivedAt ?? 0, read?.receivedAt ?? 0),
    checked: Boolean(read || current),
    refreshFailed,
    unavailable: !assessment && refreshFailed,
  };
};

export default useRoundMonitoring;
