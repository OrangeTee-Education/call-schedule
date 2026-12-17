import { useMemo, useState } from 'react'
import { rpc } from '../supabase.js'
import { iso, short, todayIso } from '../dates.js'
import { daysOffText, waitingFrom, waitingOnRows } from '../timeOff.js'
import WaitingList from './WaitingList.jsx'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

// Accepts "Jan 1 (Fri): PD", "Jan 1: PD" or "2027-01-01 PD", one day per line.
function parseLines(text, year) {
  const rows = []
  const problems = []
  text.split('\n').map((l) => l.trim()).filter(Boolean).forEach((line) => {
    let m = line.match(/^(\d{4}-\d{2}-\d{2})\s*[:\s]\s*([A-Za-z]{2,3})\b/)
    if (m) return rows.push({ day: m[1], initials: m[2].toUpperCase(), line })
    m = line.match(/^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:\s*\([A-Za-z]+\))?\s*:\s*([A-Za-z]{2,3})\b/)
    if (m && MONTHS.includes(m[1].toLowerCase())) {
      const d = new Date(year, MONTHS.indexOf(m[1].toLowerCase()), Number(m[2]))
      return rows.push({ day: iso(d), initials: m[3].toUpperCase(), line })
    }
    problems.push(line)
  })
  return { rows, problems }
}

export default function ImportSchedule({ data, reload, openApprovals }) {
  const [year, setYear] = useState(2027)
  const [text, setText] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const known = new Set(data.people.map((p) => p.initials))
  const { rows, problems } = useMemo(() => parseLines(text, year), [text, year])
  const unknown = rows.filter((r) => !known.has(r.initials))
  // With nothing pasted yet, show everything still to decide. With a month pasted, only what holds it up.
  const waiting = rows.length > 0 ? waitingOnRows(data, rows) : waitingFrom(data, todayIso())
  const onDaysOff = data.people
    .map((p) => ({ who: p.initials, text: daysOffText(data, p.id, rows.filter((r) => r.initials === p.initials).map((r) => r.day)) }))
    .filter((x) => x.text)
  // A past day can be filled in, or the person on it confirmed, but not switched to someone else (#41).
  const switched = rows.filter((r) => r.day < todayIso() && data.assignments[r.day]
    && data.peopleById[data.assignments[r.day].person_id]?.initials !== r.initials)
  const ready = rows.length > 0 && unknown.length === 0 && problems.length === 0 && waiting.length === 0 && onDaysOff.length === 0 && switched.length === 0

  async function save() {
    setBusy(true)
    setError('')
    try {
      setResult(await rpc('import_confirmed', { p_rows: rows.map(({ day, initials }) => ({ day, initials })) }))
      setText('')
      await reload()
    } catch (e) {
      setError(e.message)
      await reload() // the refusal may be about something that changed since this page loaded, so show it
    }
    setBusy(false)
  }

  return (
    <div className="stack narrow">
      <h1 className="month-title">Enter the confirmed schedule</h1>
      {waiting.length > 0 && (
        <section className="todo" aria-label="Requests to decide first">
          <h2>{rows.length > 0 ? 'Decide these before you can save' : 'Decide these first'}</h2>
          <p>{rows.length > 0 ? 'These requests touch the days you entered.' : 'A month can’t be saved while a request that touches it is waiting.'}</p>
          <WaitingList requests={waiting} data={data} openApprovals={openApprovals} />
        </section>
      )}
      <div className="card">
        <p className="small">Paste a month, one day per line, like <code>Jan 1 (Fri): PD</code>. Saved days count as confirmed and replace any committed day on the same date. A day that has passed can be filled in or confirmed, but not switched to someone else.</p>
        <label className="inline">Year
          <select value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[2027, 2028, 2029].map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        <label className="small">Schedule
          <textarea rows={12} value={text} onChange={(e) => { setText(e.target.value); setResult(null); setError('') }} placeholder={'Jan 1 (Fri): JG\nJan 2 (Sat): JG'} />
        </label>
        {rows.length > 0 && (
          <p className="small">{rows.length} days read, {short(rows[0].day)} to {short(rows[rows.length - 1].day)}.</p>
        )}
        {problems.length > 0 && <ul className="warn">{problems.map((p, i) => <li key={i}>Couldn't read: “{p}”</li>)}</ul>}
        {unknown.length > 0 && <ul className="warn">{unknown.map((r, i) => <li key={i}>Unknown initials {r.initials}: “{r.line}”</li>)}</ul>}
        {onDaysOff.length > 0 && (
          <div>
            <p className="error">These people are on call on a day they’re off. Put someone else on those days:</p>
            <ul className="warn">{onDaysOff.map((x) => <li key={x.who}><b>{x.who}</b> is {x.text}</li>)}</ul>
          </div>
        )}
        {switched.length > 0 && (
          <div>
            <p className="error">These days have passed, so they can't be switched to someone else:</p>
            <ul className="warn">{switched.map((r) => <li key={r.day}>{short(r.day)}: {data.peopleById[data.assignments[r.day].person_id]?.initials} is on it, not {r.initials}</li>)}</ul>
          </div>
        )}
        <div className="btn-row">
          <button className="btn primary" disabled={busy || !ready} onClick={save}>Save {rows.length || ''} days</button>
        </div>
        {error && <p className="error lines" role="alert">{error}</p>}
        {result && (
          <div className="ok">
            Saved {result.imported} days.
            {result.mismatches.length > 0 && (
              <ul className="warn">{result.mismatches.map((m, i) => <li key={i}>{short(m.day)}: committed to {m.committed}, confirmed as {m.confirmed}</li>)}</ul>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
