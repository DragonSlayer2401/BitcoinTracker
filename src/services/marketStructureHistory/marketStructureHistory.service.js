// Missing pages can recover before the next closed-hour refresh.
export const getStructureRefreshInterval = (status, sourceId) => {
  if (status === 'available') return 3_600_000;
  return sourceId === 'coinbase-btc-usd' ? 15_000 : 300_000;
};
