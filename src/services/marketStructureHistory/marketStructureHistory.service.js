// Missing pages can recover before the next closed-hour refresh.
export const getStructureRefreshInterval = (status) =>
  status === 'available' ? 3_600_000 : 300_000;
