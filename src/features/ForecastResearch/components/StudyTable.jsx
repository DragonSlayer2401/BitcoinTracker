const StudyTable = ({ title, columns, rows, rowKeys }) => (
  <div className="table-responsive" tabIndex={0} role="region" aria-label={title + ' table'}>
    <table className="journal-rounds" aria-label={title}>
      <thead>
        <tr>
          {columns.map((heading) => (
            <th scope="col" key={heading}>
              {heading}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, ...cells], rowIndex) => (
          <tr key={rowKeys?.[rowIndex] ?? label + '/' + cells[0]}>
            <th scope="row">{label}</th>
            {cells.map((value, index) => (
              <td key={columns[index + 1]}>{value ?? '—'}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export default StudyTable;
