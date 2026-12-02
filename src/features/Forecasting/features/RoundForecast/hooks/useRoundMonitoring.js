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

const useRoundMonitoring = (now, selectedStart) => {
  const active = getOpeningRound(now);
  const startsAt = selectedStart ?? active?.startsAt;
  const observation = useRoundRequest(
    active?.startsAt,
    Math.floor(now / 2000),
    observeCurrentRound,
    latest,
  );
  const read = useRoundRequest(startsAt, Math.floor(now / 10_000), readRoundAssessment, latest);
  const current = startsAt === active?.startsAt ? observation : null;
  return {
    assessment: latest(current?.record, read?.record),
    receivedAt: Math.max(current?.receivedAt ?? 0, read?.receivedAt ?? 0),
    checked: Boolean(read || current),
    unavailable: Boolean(current?.failed || (read?.failed && !current?.record)),
  };
};

export default useRoundMonitoring;
