import 'server-only';
import { readDataset } from './dataset.repository';
import { readArchive } from './archive.repository';
import { summarizeInputs } from './progress.repository';
import { replayOpening } from './opening.repository';

export const auditTraining = async (tx, asOf) => {
  const rows = await readDataset(tx, asOf, { includeContext: true });
  const historical = await readArchive(tx, asOf);
  const countBy = (key) =>
    Object.fromEntries(
      Object.entries(Object.groupBy(historical, key)).map(([name, group]) => [name, group.length]),
    );
  const observations = [];
  for (const row of rows) {
    const {
      startsAt,
      expiresAt,
      issuedAt,
      schema,
      valid,
      settledAt,
      outcome,
      reason,
      exclusion,
      features,
    } = row;
    let replay;
    try {
      replay = (await replayOpening(tx, startsAt)).status;
    } catch {
      replay = 'failed_verification';
    }
    observations.push({
      startsAt,
      issuedAt,
      schema,
      completed: expiresAt <= asOf,
      settledAt,
      outcome,
      eligible: Boolean(valid && outcome),
      exclusion: row.snapshot ? (exclusion ?? (valid ? null : reason)) : reason,
      replay,
      optionalNulls: features
        ? Object.values(features).filter((value) => value === null).length
        : null,
      observedBrti: features?.timing_referenceSamples ?? null,
      proxyOpen: row.proxyOpeningComplete ?? false,
      proxyClose: expiresAt <= asOf ? (row.proxyClosingComplete ?? false) : null,
      pathComplete: expiresAt <= asOf ? Boolean(row.pathBars) : null,
    });
  }
  return {
    asOf,
    ...summarizeInputs(rows, asOf),
    historical: {
      classes: countBy((row) => row.category),
      details: countBy((row) => row.reason ?? row.category),
    },
    missingProxyPairs: observations.filter(
      (row) => row.completed && (!row.proxyOpen || !row.proxyClose),
    ).length,
    missingPaths: observations.filter((row) => row.pathComplete === false).length,
    observations,
  };
};
