// These names belonged to the browser recorder used before chart-pattern forecasts.
export const clearRetiredForecastStorage = () => {
  try {
    const storage = window.localStorage;
    for (const key of Object.keys(storage)) {
      if (
        key === 'bitcoin-tracker:journal:v1' ||
        key === 'bitcoin-tracker:automatic-forecast:v1' ||
        key === 'bitcoin-tracker:forecast-preferences:v1' ||
        key === 'bitcoin-tracker:background-research' ||
        key.startsWith('bitcoin-tracker:background-research:')
      ) {
        storage.removeItem(key);
      }
    }
  } catch {
    // A browser can deny local storage and still allow IndexedDB.
  }
  try {
    window.indexedDB?.deleteDatabase('bitcoin-tracker-evidence');
  } catch {
    // Retry on the next load if this profile currently blocks database access.
  }
};
