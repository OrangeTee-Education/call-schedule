import { useState } from 'react'
import { dayList } from '../dates.js'
import { canDecide } from './Approvals.jsx'
import { typeLabel } from './Chip.jsx'

// Requests that still need a decision. Shown on the calendar, and in the bar while a month is being built. Any scheduler can decide any of
// them but their own (#44), and each one you can decide has a button that opens it on the calendar.
export default function WaitingList({ requests, data, openRequest }) {
  return (
    <ul className="waiting">
      {requests.map((r) => {
        const what = `${data.peopleById[r.person_id]?.initials} ${r.status === 'withdrawal_pending' ? 'withdraw ' : ''}${typeLabel(r.type)}`
        return (
          <li key={r.id}>
            <b>{what}</b> · {dayList(r.days)}
            {canDecide(r, data)
              ? <> <button className="link-btn strong" onClick={() => openRequest(r.id)} aria-label={`Show ${what} ${dayList(r.days)} on the calendar`}>Show on calendar</button></>
              : <span className="muted small"> · your own, another scheduler decides</span>}
          </li>
        )
      })}
    </ul>
  )
}

// On a phone (#11) the requests are one line, so the month starts higher up. A tap opens the list.
export function WaitingFold({ title, ...list }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="todo fold" aria-label={title}>
      <button className="fold-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {title}<span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && <WaitingList {...list} />}
    </section>
  )
}
