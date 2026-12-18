import { Fragment, useState } from 'react';
import { formatDateTime } from '@/utils/format.utils';
import { decimal, reading, words } from '../utils/featureDisplay.utils';
import { Choice, Readings } from './FeatureReadings';

const pageSize = 25;
const columns = [
  ['name', 'Feature'],
  ['category', 'Category'],
  ['timeframe', 'Timeframe'],
  ['value', 'Value'],
  ['available', 'Available'],
  ['status', 'Selection status'],
  ['reason', 'Reason'],
  ['coefficient', 'Coefficient'],
  ['importance', 'Importance'],
  ['difference', 'UP vs baseline'],
  ['count', 'Historical samples'],
  ['trainingCount', 'Training samples'],
];

const Definitions = ({ feature }) => (
  <>
    <p>{feature.description}</p>
    <Readings
      entries={[
        ['Identifier', feature.key],
        ['Schema', feature.featureSchemaVersion],
        ['Models', reading(feature.models)],
        ['Family', words(feature.family)],
        ['Definition', feature.definition],
        ['Source', feature.source],
        ['Calculation', feature.calculation],
        ['History', reading(feature.history)],
        ['Warm-up', reading(feature.warmup)],
        ['Type', feature.dataType],
        ['Units', feature.units],
        ['Normalization', feature.normalization],
        ['Missing values', feature.missingPolicy],
        ['Available by', formatDateTime(feature.availableAt)],
        ['Training eligible', reading(feature.trainingEligible)],
        ['Live eligible', reading(feature.liveEligible)],
        ['Calculated', reading(feature.calculated)],
        ['Selected', reading(feature.selected)],
        ['Active at inference', reading(feature.active)],
        ['Material', reading(feature.material)],
        ['Missing flag fitted', reading(feature.hasMissingFlag)],
        ['Missing flag coefficient', decimal(feature.missingCoefficient)],
        ['Used by a tree split', reading(feature.splitUsed)],
        ['Dependencies', reading(feature.dependencies)],
        ['Potential redundancy', reading(feature.redundancy)],
      ]}
    />
  </>
);

const distinctOptions = (rows, field, label) => [
  ['', label],
  ...[...new Set(rows.map((row) => row[field]).filter(Boolean))]
    .sort()
    .map((value) => [value, words(value)]),
];

const compare = (left, right, ascending) => {
  if (left == null || right == null) return Number(left == null) - Number(right == null);
  const difference = typeof left === 'string' ? left.localeCompare(right) : left - right;
  return ascending ? difference : -difference;
};

const formatCell = (field, value) => {
  if (field === 'difference') return Number.isFinite(value) ? decimal(100 * value) + ' pp' : '—';
  if (field === 'status' || field === 'category') return words(value);
  return reading(value);
};

const FeatureRegistry = ({ registry, research, observedAt }) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [availability, setAvailability] = useState('');
  const [use, setUse] = useState('');
  const [sort, setSort] = useState({ column: 'name', ascending: true });
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState('');
  const rows = registry?.rows ?? [];
  if (!rows.length) return <p>No statistical feature registry is available for this model.</p>;
  const term = search.trim().toLowerCase();
  const matches = rows
    .filter(
      (row) =>
        (!category || row.category === category) &&
        (!status || row.status === status) &&
        (!use || row[use]) &&
        (!availability || String(row.available) === availability) &&
        [row.name, row.key, row.description, row.family, row.reason]
          .join(' ')
          .toLowerCase()
          .includes(term),
    )
    .map((row) => {
      const history = research?.effectiveness?.[row.key];
      return { ...row, difference: history?.difference, count: history?.count };
    })
    .sort(
      (a, b) =>
        compare(a[sort.column], b[sort.column], sort.ascending) || a.key.localeCompare(b.key),
    );
  const pageCount = Math.ceil(matches.length / pageSize);
  const current = Math.max(0, Math.min(page, pageCount - 1));
  const offset = pageSize * current;
  const filterBy = (change) => (value) => {
    change(value);
    setPage(0);
  };
  return (
    <>
      <p>
        Values reflect the snapshot at {formatDateTime(observedAt)}. Choose a feature for its
        definition. Importance measures the absolute log-odds contribution on this snapshot. The
        historical UP difference is descriptive and measured in percentage points (pp).
      </p>
      <div className="feature-fields">
        <label>
          Search features
          <input
            className="form-control form-control-sm mt-1"
            type="search"
            value={search}
            onChange={(event) => filterBy(setSearch)(event.target.value)}
          />
        </label>
        <Choice
          label="Category"
          value={category}
          onChange={filterBy(setCategory)}
          options={distinctOptions(rows, 'category', 'All categories')}
        />
        <Choice
          label="Selection status"
          value={status}
          onChange={filterBy(setStatus)}
          options={distinctOptions(rows, 'status', 'All statuses')}
        />
        <Choice
          label="Availability"
          value={availability}
          onChange={filterBy(setAvailability)}
          options={[
            ['', 'All values'],
            ['true', 'Available'],
            ['false', 'Unavailable'],
          ]}
        />
        <Choice
          label="Model use"
          value={use}
          onChange={filterBy(setUse)}
          options={[
            ['', 'All features'],
            ['trainingEligible', 'Training eligible'],
            ['selected', 'Selected'],
            ['active', 'Active at inference'],
            ['material', 'Material'],
            ['excluded', 'Excluded'],
          ]}
        />
      </div>
      <div className="d-flex align-items-center flex-wrap gap-2 my-2">
        <span className="me-auto" role="status">
          {matches.length
            ? offset +
              1 +
              '–' +
              Math.min(offset + pageSize, matches.length) +
              ' of ' +
              matches.length +
              ' features'
            : 'No matching features.'}
        </span>
        {pageCount > 1 && (
          <>
            <button
              className="btn btn-sm btn-outline-secondary"
              disabled={!current}
              type="button"
              onClick={() => setPage(current - 1)}
            >
              Previous
            </button>
            <button
              className="btn btn-sm btn-outline-secondary"
              disabled={current + 1 >= pageCount}
              type="button"
              onClick={() => setPage(current + 1)}
            >
              Next
            </button>
          </>
        )}
      </div>
      {matches.length > 0 && (
        <div
          className="table-responsive"
          role="region"
          aria-label="Feature registry table"
          tabIndex={0}
        >
          <table className="journal-rounds feature-registry" aria-label="Feature registry">
            <thead>
              <tr>
                {columns.map(([field, label]) => {
                  const sorted = sort.column === field;
                  return (
                    <th
                      key={field}
                      scope="col"
                      aria-sort={sorted ? (sort.ascending ? 'ascending' : 'descending') : undefined}
                    >
                      <button
                        type="button"
                        className="feature-sort"
                        onClick={() => {
                          setPage(0);
                          setSort({ column: field, ascending: !sorted || !sort.ascending });
                        }}
                      >
                        {label}{' '}
                        <span aria-hidden="true">
                          {sorted ? (sort.ascending ? '↑' : '↓') : '↕'}
                        </span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {matches.slice(offset, offset + pageSize).map((row) => (
                <Fragment key={row.key}>
                  <tr>
                    <th scope="row">
                      <button
                        type="button"
                        className="feature-link"
                        aria-expanded={expanded === row.key}
                        onClick={() => setExpanded(expanded === row.key ? '' : row.key)}
                      >
                        {row.name}
                      </button>
                    </th>
                    {columns.slice(1).map(([field]) => (
                      <td key={field}>{formatCell(field, row[field])}</td>
                    ))}
                  </tr>
                  {expanded === row.key && (
                    <tr>
                      <td colSpan={columns.length}>
                        <div className="feature-definitions">
                          <Definitions feature={row} />
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
};

export default FeatureRegistry;
