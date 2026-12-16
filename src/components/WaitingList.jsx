import { dayList } from '../dates.js'
import { decider } from '../timeOff.js'
import { canDecide } from './Approvals.jsx'
import { typeLabel } from './Chip.jsx'

// Requests that still need a decision, and who makes it. Shown on the calendar and on Enter schedule.
// The button is only there if you can decide one of them, so it never leads to an empty Approvals page.
export default function WaitingList({ requests, data, openApprovals }) {
  return (
    <>
      <ul className="waiting">
        {requests.map((r) => (
          <li key={r.id}>
            <b>{data.peopleById[r.person_id]?.initials}</b> {r.status === 'withdrawal_pending' && 'withdraw '}{typeLabel(r.type)} · {dayList(r.days)} · <b>{decider(data, r)}</b> decides
          </li>
        ))}
      </ul>
      {requests.some((r) => canDecide(r, data)) && <button className="btn" onClick={openApprovals}>Go to Approvals</button>}
    </>
  )
}
