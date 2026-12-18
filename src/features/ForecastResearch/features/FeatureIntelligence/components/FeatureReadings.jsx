export const Readings = ({ entries }) => (
  <dl className="feature-readings">
    {entries.map(([name, value]) => (
      <div key={name}>
        <dt>{name}</dt>
        <dd>{value ?? '—'}</dd>
      </div>
    ))}
  </dl>
);

export const Choice = ({ label, options, value, onChange }) => (
  <label className="feature-choice">
    {label}
    <select
      className="form-select form-select-sm mt-1"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map(([id, name]) => (
        <option key={id} value={id}>
          {name}
        </option>
      ))}
    </select>
  </label>
);

export const ReviewStatus = ({ query, children }) => {
  if (query.isError)
    return <p role="alert">This report is unavailable. Refresh results to retry.</p>;
  if (!query.currentData) return <p role="status">Loading feature evidence…</p>;
  return (
    <>
      {query.isFetching && <p role="status">Refreshing feature evidence…</p>}
      {children(query.currentData)}
    </>
  );
};
