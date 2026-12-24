// Compact counts: weekdays (non-holiday Mon–Thu), weekend blocks (fractional after a split swap), holidays, total days.
// `highlight` is a person whose row stands out, while their request is open on the calendar (#44).
// `changes` is what a month being built adds ({ personId: { weekdays, ... } }, #32): each number includes it, and
// shows how much it moved, like "+1".
const KEYS = ['weekdays', 'weekend_blocks', 'holidays', 'total']
const fmt = (n) => Number(n).toFixed(2).replace(/\.00$/, '')
const fmtChange = (n) => (n > 0 ? '+' : '−') + fmt(Math.abs(n))

const rowsOf = (data, year, scope) => data.counts.filter((c) => c.year === year && c.scope === scope).sort((a, b) => a.initials.localeCompare(b.initials))
const withChanges = (changes) => (r, k) => Number(r[k]) + (changes?.[r.person_id]?.[k] ?? 0)

export default function CountsTable({ data, year, scope, highlight, changes = null }) {
  const rows = rowsOf(data, year, scope)
  const value = withChanges(changes)
  const moved = (r, k) => Math.round((changes?.[r.person_id]?.[k] ?? 0) * 100) / 100
  const sum = (k) => rows.reduce((t, r) => t + value(r, k), 0)
  const cell = (r, k) => {
    const m = moved(r, k)
    return (
      <td key={k} className={'num' + (m ? ' changed' : '')}>
        {fmt(value(r, k))}
        {m !== 0 && <span className="delta" aria-label={`, ${m > 0 ? 'up' : 'down'} ${fmt(Math.abs(m))} in your draft`}>{fmtChange(m)}</span>}
      </td>
    )
  }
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
            {KEYS.map((k) => cell(r, k))}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          {KEYS.map((k) => <td key={k} className="num">{fmt(sum(k))}</td>)}
        </tr>
      </tfoot>
    </table>
  )
}

// Everyone's total and weekends with the draft included, in the bar at the bottom of a phone while a month is being
// built (#11). It's one button, which opens the full table.
export function CountsStrip({ data, year, changes, open, onClick }) {
  const rows = rowsOf(data, year, 'anticipated')
  const value = withChanges(changes)
  const line = (name, cell, className) => (
    <span className={`strip-line ${className}`}><span>{name}</span>{rows.map((r) => <span key={r.person_id}>{cell(r)}</span>)}</span>
  )
  return (
    <button className="counts-strip" aria-expanded={open} onClick={onClick} style={{ '--people': rows.length }}
      aria-label={`${year} counts with your draft: ${rows.map((r) => `${r.initials} ${fmt(value(r, 'total'))} total, ${fmt(value(r, 'weekend_blocks'))} weekends`).join('; ')}`}>
      {line('', (r) => r.initials, 'who-line')}
      {line('Total', (r) => fmt(value(r, 'total')), '')}
      {line('Wknds', (r) => fmt(value(r, 'weekend_blocks')), '')}
    </button>
  )
}
