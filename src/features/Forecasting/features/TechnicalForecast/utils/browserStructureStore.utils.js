const storeName = 'series';
const encode = async (checkpoint) => {
  if (
    !globalThis.CompressionStream ||
    !globalThis.DecompressionStream ||
    !globalThis.Blob?.prototype.stream
  )
    return { checkpoint };
  const compressed = new Blob([JSON.stringify(checkpoint)])
    .stream()
    .pipeThrough(new CompressionStream('gzip'));
  return { gzip: await new Response(compressed).arrayBuffer() };
};
const decode = async (entry) => {
  if (!entry.gzip) return entry.checkpoint;
  const content = new Blob([entry.gzip]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(content).text());
};

/** A transaction compares observation times so a slow tab cannot replace newer evidence. */
export const openBrowserStructureStore = (database = globalThis.indexedDB) =>
  new Promise((resolve, reject) => {
    const request = database.open('bitcoin-tracker-technical-structure', 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore(storeName, { keyPath: ['sourceId', 'provenance'] });
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const writes = new Set();
      db.onversionchange = () => db.close();
      const read = () =>
        new Promise((done, fail) => {
          const result = db.transaction(storeName).objectStore(storeName).getAll();
          result.onsuccess = () => done(Promise.all(result.result.map(decode)));
          result.onerror = () => fail(result.error);
        });
      const write = async (checkpoint) => {
        const data = await encode(checkpoint);
        return new Promise((done, fail) => {
          const transaction = db.transaction(storeName, 'readwrite');
          const store = transaction.objectStore(storeName);
          const previous = store.get([checkpoint.sourceId, checkpoint.provenance]);
          previous.onsuccess = () => {
            if (!previous.result || previous.result.decisionAt < checkpoint.decisionAt)
              store.put({
                sourceId: checkpoint.sourceId,
                provenance: checkpoint.provenance,
                decisionAt: checkpoint.decisionAt,
                ...data,
              });
          };
          transaction.oncomplete = () => done();
          transaction.onabort = () => fail(transaction.error);
        });
      };
      const save = (checkpoint) => {
        const pending = write(checkpoint);
        writes.add(pending);
        return pending.finally(() => writes.delete(pending));
      };
      const close = () => {
        if (writes.size) Promise.allSettled(writes).then(() => db.close());
        else db.close();
      };
      resolve({ read, save, close });
    };
  });
