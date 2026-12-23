import { useState } from 'react'

const COLS = [['sun', 'Sun'], ['mon', 'Mon'], ['tue', 'Tue'], ['wed', 'Wed'], ['thu', 'Thu'], ['fri', 'Fri'], ['sat', 'Sat']]

function Breakdown({ data, year, scope, title, subtitle }) {
  const rows = data.counts.filter((c) => c.year === year && c.scope === scope).sort((a, b) => a.initials.localeCompare(b.initials))
  const sum = (k) => rows.reduce((t, r) => t + Number(r[k]), 0)
  const blocks = (n) => Number(n).toFixed(2).replace(/\.00$/, '')
  const target = data.settings[year]?.weekend_target ?? { high: 9, low: 8 }
  return (
    <div className="card">
      <h2>{title}</h2>
      <p className="muted small">{subtitle}</p>
      <div className="table-scroll">
        <table className="t wide">
          <thead>
            <tr>
              <th scope="col" style={{ width: '10%' }}>Name</th>
              {COLS.map(([, l]) => <th key={l} scope="col" className="num" style={{ width: '7%' }}>{l}</th>)}
              <th scope="col" className="num" style={{ width: '9%' }}>Total</th>
              <th scope="col" className="num" style={{ width: '10%' }}>Weekends</th>
              <th scope="col" className="num" style={{ width: '9%' }}>Holidays</th>
              <th scope="col" className="num" style={{ width: '13%' }}>To {target.high} weekends</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.person_id}>
                <th scope="row">{r.initials}</th>
                {COLS.map(([k]) => <td key={k} className="num">{r[k]}</td>)}
                <td className="num strong">{r.total}</td>
                <td className="num hl">{blocks(r.weekend_blocks)}</td>
                <td className="num">{r.holidays}</td>
                <td className="num">{blocks(Math.max(0, target.high - Number(r.weekend_blocks)))}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Total</th>
              {COLS.map(([k]) => <td key={k} className="num">{sum(k)}</td>)}
              <td className="num">{sum('total')}</td>
              <td className="num">{blocks(sum('weekend_blocks'))}</td>
              <td className="num">{sum('holidays')}</td>
              <td className="num"><br /></td>
            </tr>
          </tfoot>
        </table>
      </div>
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
