const readArchivePage = async (query) => {
  const response = await fetch(`/api/research/export?${query}`, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      response.status === 401
        ? 'Research sign-in is required. Open “Check archive access”, then retry.'
        : (result.error ?? 'The research archive is unavailable. Try the export again.'),
    );
  }
  return result;
};

export async function readResearchExport(type = 'chart') {
  const rows = [];
  let after = null;
  do {
    const query = new URLSearchParams({ type, limit: '500' });
    if (after !== null) query.set('after', String(after));
    const page = await readArchivePage(query);
    if (!Array.isArray(page.rows)) throw new Error('The archive returned an invalid export.');
    rows.push(...page.rows);
    const next = page.nextCursor ?? null;
    if (next !== null && String(next) === String(after))
      throw new Error('Archive export did not advance.');
    after = next;
  } while (after !== null);
  return rows;
}
