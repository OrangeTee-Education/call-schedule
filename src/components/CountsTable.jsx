// Compact counts: weekdays (non-holiday Mon–Thu), weekend blocks (fractional after a split swap), holidays, total days.
// `highlight` is a person whose row stands out, while their request is open on the calendar (#44).
// `changes` is what a month being built adds ({ personId: { weekdays, ... } }, #32): each number includes it.
// `builtMonth` is what each person has in that month ({ name: 'January', counts: { personId: { weekdays, ... } } }, #74),
// assigned days and the draft together. Each number is then written as an addition: the rest of the year, the month in
// blue ("+6"), a line, and the year's number in bold.
const KEYS = ['weekdays', 'weekend_blocks', 'holidays', 'total']
const fmt = (n) => Number(n).toFixed(2).replace(/\.00$/, '')

const rowsOf = (data, year, scope) => data.counts.filter((c) => c.year === year && c.scope === scope).sort((a, b) => a.initials.localeCompare(b.initials))
const monthOf = (builtMonth, r, k) => Math.round((builtMonth?.counts[r.person_id]?.[k] ?? 0) * 100) / 100
const outside = (n, m) => fmt(Math.round(n * 100) / 100 - m) // the rest of the year: it plus the month's number is always the number shown
const withChanges = (changes) => (r, k) => Number(r[k]) + (changes?.[r.person_id]?.[k] ?? 0)

export default function CountsTable({ data, year, scope, highlight, changes = null, builtMonth = null }) {
  const rows = rowsOf(data, year, scope)
  const value = withChanges(changes)
  const sum = (k) => rows.reduce((t, r) => t + value(r, k), 0)
  const cell = (r, k) => {
    const m = monthOf(builtMonth, r, k)
    return (
      <td key={k} className={'num' + (m ? ' has-month' : '')}>
        {m > 0 && <span className="adding" aria-hidden="true"><span>{outside(value(r, k), m)}</span><span className="delta">+{fmt(m)}</span></span>}
        <span className={m ? 'sum' : builtMonth && k === 'total' ? 'sum-alone' : undefined}>{fmt(value(r, k))}</span>
        {m > 0 && <span className="sr">, {fmt(m)} in {builtMonth.name}</span>}
      </td>
    )
  }
  return (
    <table className={'t' + (builtMonth ? ' adds' : '')}>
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
// built (#11). The total is written as an addition, like the table's: the rest of the year, then that month in blue (#74).
// It's one button, which opens the full table.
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
      {line('Other', (r) => outside(value(r, 'total'), days(r)), 'other-line')}
      {line(`+ ${builtMonth.name.slice(0, 3)}`, (r) => days(r) > 0 && <span className="delta">+{days(r)}</span>, '')}
      {line('Total', (r) => fmt(value(r, 'total')), 'sum-line')}
      {line('Wknds', (r) => fmt(value(r, 'weekend_blocks')), '')}
    </button>
  )
}
