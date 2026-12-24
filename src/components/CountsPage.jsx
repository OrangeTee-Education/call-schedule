import { useState } from 'react'
import { usePhone } from '../phone.js'

const COLS = [['sun', 'Sun'], ['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat']]

// One table on a computer. On a phone it's two short ones, the days and then the credits, so nothing scrolls sideways (#11).
function Breakdown({ data, year, scope, title, subtitle }) {
  const phone = usePhone()
  const rows = data.counts.filter((c) => c.year === year && c.scope === scope).sort((a, b) => a.initials.localeCompare(b.initials))
  const sum = (k) => rows.reduce((t, r) => t + Number(r[k]), 0)
  const blocks = (n) => Number(n).toFixed(2).replace(/\.00$/, '')
  const target = data.settings[year]?.weekend_target ?? { high: 9, low: 8 }
  // Each column: its heading, width, what a row shows, the total at the bottom, and how it looks.
  const byDay = COLS.map(([k, l]) => ({ label: l, width: '7%', cell: (r) => r[k], sum: sum(k) }))
  const total = { label: 'Total', width: phone ? '13%' : '9%', cell: (r) => r.total, sum: sum('total'), look: ' strong' }
  const credits = [
    { label: 'Weekends', width: '10%', cell: (r) => blocks(r.weekend_blocks), sum: blocks(sum('weekend_blocks')), look: ' hl' },
    { label: 'Holidays', width: '9%', cell: (r) => r.holidays, sum: sum('holidays') },
    { label: `To ${target.high} weekends`, width: '13%', cell: (r) => blocks(Math.max(0, target.high - Number(r.weekend_blocks))), sum: <br /> },
  ]
  const table = (cols, nameWidth) => (
    <>
      <thead>
        <tr>
          <th scope="col" style={{ width: nameWidth }}>Name</th>
          {cols.map((c) => <th key={c.label} scope="col" className="num" style={phone && c !== total ? undefined : { width: c.width }}>{c.label}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.person_id}>
            <th scope="row">{r.initials}</th>
            {cols.map((c) => <td key={c.label} className={`num${c.look ?? ''}`}>{c.cell(r)}</td>)}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          {cols.map((c) => <td key={c.label} className="num">{c.sum}</td>)}
        </tr>
      </tfoot>
    </>
  )
  return (
    <div className="card">
      <h2>{title}</h2>
      <p className="muted small">{subtitle}</p>
      {phone ? (
        <>
          <table className="t">{table([...byDay, total], '14%')}</table>
          <table className="t">{table(credits, '14%')}</table>
        </>
      ) : <div className="table-scroll"><table className="t wide">{table([...byDay, total, ...credits], '10%')}</table></div>}
    </div>
  )
}

// `year` is the year to open on: the one of the month on the calendar (#66).
export default function CountsPage({ data, year: opensOn }) {
  const years = [...new Set(data.counts.filter((c) => Number(c.total) > 0).map((c) => c.year))]
  if (!years.includes(opensOn)) years.push(opensOn)
  years.sort()
  const [year, setYear] = useState(opensOn)
  return (
    <div className="stack">
      <div className="toolbar">
        <h1 className="month-title">Call counts</h1>
        <label className="inline">Year
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {years.map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
      </div>
      <Breakdown data={data} year={year} scope="actual" title={`Call counts by day of week — ${year}`} subtitle="Confirmed days worked." />
      <Breakdown data={data} year={year} scope="anticipated" title={`Anticipated call counts — ${year}`}
        subtitle="Confirmed days plus approved commitments, such as holiday sign-ups." />
      <p className="muted small">
        Weekends are Fri–Sun blocks. When a swap splits a block, each person gets the share of its three days they worked.
        A Monday holiday earns a holiday credit, not weekend credit; a Friday holiday counts as both.{year === 2027 && ' Fri Dec 31, 2027 is a call day but not a 2027 weekend block.'}
      </p>
    </div>
  )
}
