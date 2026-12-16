import { useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, long, todayIso, deadlineFor } from '../dates.js'
import { daysGivenUp } from '../timeOff.js'
import { typeLabel, STATUS_TEXT } from './Chip.jsx'

// One of your own requests, with the button to take it back. Shared by the day pop-up and My requests,
// so both use the same words and the same rules (which withdraw_request in the database enforces).
// `run(fn, okText)` runs the change, reloads the data and shows any error.
export default function OwnRequest({ request: r, data, run, busy }) {
  const [asking, setAsking] = useState(false)
  const pending = r.status === 'pending'
  const deadline = deadlineFor([...r.days].sort()[0], data.settings)
  const swapOnly = r.status === 'approved' && r.type === 'call' && todayIso() > deadline
  const canTakeBack = pending || (r.status === 'approved' && !swapOnly)
  const many = r.days.length > 1
  const givenUp = daysGivenUp(data, r)

  const takeBack = () => {
    setAsking(false)
    run(() => rpc('withdraw_request', { p_id: r.id }),
      pending ? 'Request deleted.' : 'Asked to withdraw. The scheduler has to release the days.')
  }

  return (
    <li className="req-line">
      <span><b className="cap">{typeLabel(r.type)}</b> · {dayList(r.days)}</span>
      <span className={`status ${r.status} ${r.type}`}>{STATUS_TEXT[r.status]}</span>
      {givenUp.length > 0 && <span className="muted small">You took call {dayList(givenUp)}, so you're no longer off then.</span>}
      {r.decision_note && <span className="muted small">“{r.decision_note}”</span>}
      {canTakeBack && !asking && (
        <button className="link-btn" disabled={busy} onClick={() => (many ? setAsking(true) : takeBack())}>
          {pending ? 'Delete request' : 'Ask to withdraw'}
        </button>
      )}
      {asking && canTakeBack && (
        <div className="confirm" role="group" aria-label={pending ? 'Delete this request?' : 'Ask to withdraw this request?'}>
          <p>{pending ? 'Delete the whole request?' : 'Ask to withdraw the whole request?'} It covers {r.days.length} days: <b>{dayList(r.days)}</b>.</p>
          <div className="btn-row">
            <button className="btn danger" disabled={busy} onClick={takeBack}>{pending ? `Delete all ${r.days.length} days` : 'Ask to withdraw'}</button>
            <button className="btn" autoFocus onClick={() => setAsking(false)}>Keep it</button>
          </div>
        </div>
      )}
      {swapOnly && <span className="muted small">The deadline was {long(deadline)}. Changes are swaps now.</span>}
    </li>
  )
}
