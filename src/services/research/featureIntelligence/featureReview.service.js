import 'server-only';
import { readFeatureEvidence } from './featureEvidence.repository';
import { buildFeatureReport } from './featureReport.service';
import { saveFeatureIntelligence } from './featureIntelligence.repository';

export const reviewFeatures = async (client, persist = false) => {
  const start = performance.now();
  const evidence = await readFeatureEvidence(client, Date.now());
  const loaded = performance.now();
  const report = buildFeatureReport(evidence);
  const timing = {
    ...report.timing,
    readMs: loaded - start,
    researchMs: performance.now() - loaded,
  };
  if (persist) {
    const saved = await saveFeatureIntelligence(client, report);
    return { asOf: report.summary.asOf, calls: report.calls.length, ...timing, ...saved };
  }
  return {
    ...report.summary,
    timing,
    audit: report.audit,
    research: Object.fromEntries(report.research),
  };
};
