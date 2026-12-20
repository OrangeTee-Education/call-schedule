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
