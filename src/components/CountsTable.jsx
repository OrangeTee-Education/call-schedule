// Compact counts: weekdays (non-holiday Mon–Thu), weekend blocks (fractional after a split swap), holidays, total days.
// `highlight` is a person whose row stands out, while their request is open on the calendar (#44).
// `changes` is what a month being built adds ({ personId: { weekdays, ... } }, #32): each number includes it.
// `builtMonth` is what each person has in that month ({ name: 'January', counts: { personId: { weekdays, ... } } }, #74),
// assigned days and the draft together: the small blue number, like "+6".
const KEYS = ['weekdays', 'weekend_blocks', 'holidays', 'total']
const fmt = (n) => Number(n).toFixed(2).replace(/\.00$/, '')

const rowsOf = (data, year, scope) => data.counts.filter((c) => c.year === year && c.scope === scope).sort((a, b) => a.initials.localeCompare(b.initials))
const monthOf = (builtMonth, r, k) => Math.round((builtMonth?.counts[r.person_id]?.[k] ?? 0) * 100) / 100
const withChanges = (changes) => (r, k) => Number(r[k]) + (changes?.[r.person_id]?.[k] ?? 0)

export default function CountsTable({ data, year, scope, highlight, changes = null, builtMonth = null }) {
  const rows = rowsOf(data, year, scope)
  const value = withChanges(changes)
  const sum = (k) => rows.reduce((t, r) => t + value(r, k), 0)
  const cell = (r, k) => {
    const m = monthOf(builtMonth, r, k)
    return (
      <td key={k} className={'num' + (m ? ' has-month' : '')}>
        {fmt(value(r, k))}
        {m > 0 && <span className="delta" aria-label={`, ${fmt(m)} in ${builtMonth.name}`}>+{fmt(m)}</span>}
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
// built (#11), and in blue how many of the total are in that month (#74). It's one button, which opens the full table.
export function CountsStrip({ data, year, changes, builtMonth, open, onClick }) {
  const rows = rowsOf(data, year, 'anticipated')
  const value = withChanges(changes)
  const days = (r) => monthOf(builtMonth, r, 'total')
  const line = (name, cell, className) => (
    <span className={`strip-line ${className}`}><span>{name}</span>{rows.map((r) => <span key={r.person_id}>{cell(r)}</span>)}</span>
  )
  return (
    <button className="counts-strip" aria-expanded={open} onClick={onClick} style={{ '--people': rows.length }}
      aria-label={`${year} counts with your draft: ${rows.map((r) => `${r.initials} ${fmt(value(r, 'total'))} total, ${fmt(value(r, 'weekend_blocks'))} weekends, ${days(r)} days in ${builtMonth.name}`).join('; ')}`}>
      {line('', (r) => r.initials, 'who-line')}
      {line('Total', (r) => <>{fmt(value(r, 'total'))}{days(r) > 0 && <span className="delta"> +{days(r)}</span>}</>, '')}
      {line('Wknds', (r) => fmt(value(r, 'weekend_blocks')), '')}
    </button>
  )
}
