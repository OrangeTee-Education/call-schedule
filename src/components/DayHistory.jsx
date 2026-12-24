import { useEffect, useRef, useState } from 'react'
import { dayTrail, stepAt } from '../history.js'
import { useHistory } from './HistoryPage.jsx'

// What happened to one day, in its pop-up (#8). It's one closed line until someone opens it, so the pop-up stays short on
// a phone, and nothing is asked of the database until then. Every step is there, oldest first.
export default function DayHistory({ data, day, openHistory }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="day-history">
      <button className="fold-line" aria-expanded={open} onClick={() => setOpen(!open)}>History of this day<span aria-hidden="true">{open ? '▴' : '▾'}</span></button>
      {open && <Trail data={data} day={day} openHistory={openHistory} />}
    </div>
  )
}

function Trail({ data, day, openHistory }) {
  const { cards, error } = useHistory(day.slice(0, 7), data)
  const ref = useRef(null)
  const ready = Boolean(cards)
  // It opens at the bottom of the pop-up, often below the part that shows.
  useEffect(() => { if (ready) ref.current?.scrollIntoView({ block: 'nearest' }) }, [ready])
  if (error) return <p className="error" role="alert">Couldn't load the history: {error}</p>
  if (!cards) return <p className="muted small">Loading…</p>
  const trail = dayTrail(cards, day)
  return (
    <div className="trail" ref={ref}>
      {trail.length === 0 ? <p className="muted small">Nothing has happened to this day yet.</p> : (
        <ol className="steps">
          {trail.map((s) => <li key={s.id}><time dateTime={s.at}>{stepAt(s.at)}</time><div>{s.text}</div></li>)}
        </ol>
      )}
      <button className="link-btn" onClick={() => openHistory(day.slice(0, 7))}>Open on the History page</button>
    </div>
  )
}
