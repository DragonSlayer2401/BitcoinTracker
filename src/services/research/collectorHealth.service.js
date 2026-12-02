import 'server-only';
import * as researchRepository from './research.repository';
import {
  COLLECTOR_HEALTH_POLICY,
  getCollectorHealth as summarizeCollectorHealth,
} from '@/features/ForecastResearch/features/EvidenceCollection/utils/collectorHealth.utils';

export const createCollectorHealthService = (repository) => ({
  async getCollectorHealth({ now = Date.now() } = {}) {
    const [heartbeats, { evidence }] = await Promise.all([
      repository.readCollectorHeartbeats(),
      repository.getCollectorHealthRows({
        since: now - COLLECTOR_HEALTH_POLICY.reportingWindowMs,
        now,
      }),
    ]);
    return summarizeCollectorHealth({ heartbeats, evidence, now });
  },
});
export const getCollectorHealth =
  createCollectorHealthService(researchRepository).getCollectorHealth;
