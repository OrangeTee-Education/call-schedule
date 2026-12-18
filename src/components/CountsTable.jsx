// Compact counts: weekdays (non-holiday Mon–Thu), weekend blocks (fractional after a split swap), holidays, total days.
// `highlight` is a person whose row stands out, while their request is open on the calendar (#44).
export default function CountsTable({ data, year, scope, highlight }) {
  const rows = data.counts.filter((c) => c.year === year && c.scope === scope).sort((a, b) => a.initials.localeCompare(b.initials))
  const sum = (k) => rows.reduce((t, r) => t + Number(r[k]), 0)
  const fmtBlocks = (n) => Number(n).toFixed(2).replace(/\.00$/, '')
  return (
    <table className="t">
      <thead>
        <tr>
          <th scope="col" style={{ width: '16%' }}>Name</th>
          <th scope="col" className="num" style={{ width: '21%' }}>Weekdays</th>
          <th scope="col" className="num" style={{ width: '21%' }}>Weekends</th>
          <th scope="col" className="num" style={{ width: '21%' }}>Holidays</th>
          <th scope="col" className="num" style={{ width: '21%' }}>Total</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.person_id} className={r.person_id === highlight ? 'hl-row' : undefined} aria-current={r.person_id === highlight ? 'true' : undefined}>
            <th scope="row">{r.initials}</th>
            <td className="num">{r.weekdays}</td>
            <td className="num">{fmtBlocks(r.weekend_blocks)}</td>
            <td className="num">{r.holidays}</td>
            <td className="num">{r.total}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          <td className="num">{sum('weekdays')}</td>
          <td className="num">{fmtBlocks(sum('weekend_blocks'))}</td>
          <td className="num">{sum('holidays')}</td>
          <td className="num">{sum('total')}</td>
        </tr>
      </tfoot>
    </table>
  )
}
