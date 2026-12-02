import { useReducer } from 'react';
import { readRoundChartHistory } from '@/services/research/roundAnnotations/roundAnnotations.client.service';
import { getOpeningRound } from '../utils/roundSchedule.utils';
import useRoundRequest from './useRoundRequest';

const keepLatest = (previous, incoming) =>
  incoming && (!previous || incoming.asOf >= previous.asOf) ? incoming : previous;

const useRoundChartHistory = ({ now, startsAt }) => {
  const [revision, refresh] = useReducer((value) => value + 1, 0);
  const active = getOpeningRound(now);
  const selected = startsAt ?? active?.startsAt;
  const interval = selected === active?.startsAt ? 10_000 : 60_000;
  const tick = Math.floor(now / interval) + '/' + revision;
  const result = useRoundRequest(selected, tick, readRoundChartHistory, keepLatest);
  const snapshot = result?.record ?? null;
  let status = 'loading';
  if (result?.failed) status = 'error';
  else if (snapshot) status = snapshot.status === 'available' ? 'ready' : 'missing';
  return { snapshot, status, refresh };
};

export default useRoundChartHistory;
