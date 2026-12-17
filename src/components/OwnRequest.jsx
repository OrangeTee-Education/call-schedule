import { useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, long, todayIso, daysDeadline } from '../dates.js'
import { daysGivenUp, takingBack, whoHasNow } from '../timeOff.js'
import { typeLabel, STATUS_TEXT } from './Chip.jsx'

// One of your own requests, with the button to take it back. Shared by the day pop-up and My requests,
// so both use the same words and the same rules (which withdraw_request in the database enforces).
// `run(fn, okText)` runs the change, reloads the data and shows any error.
export default function OwnRequest({ request: r, data, run, busy }) {
  const [asking, setAsking] = useState(false)
  const pending = r.status === 'pending'
  const deadline = daysDeadline(r.days, data)
  const closed = todayIso() > deadline
  // Days on a finished schedule can't be withdrawn, only swapped. If that's all of them, there's nothing to withdraw.
  const { finished, had, opens, passed } = takingBack(data, r)
  const allFinished = finished.length > 0 && opens.length + passed.length === 0
  const swapOnly = r.status === 'approved' && r.type === 'call' && (closed || allFinished)
  const canTakeBack = pending || (r.status === 'approved' && !swapOnly)
  const many = r.days.length > 1
  const givenUp = daysGivenUp(data, r)
  const movedOn = r.type === 'call' ? whoHasNow(data, givenUp) : ''
  const decidedBy = ['approved', 'denied'].includes(r.status) && data.peopleById[r.decided_by]?.initials
  const kept = r.status === 'denied' ? [...finished, ...passed] : [] // an approval that was overruled

  const takeBack = () => {
    setAsking(false)
    run(() => rpc('withdraw_request', { p_id: r.id }),
      pending ? 'Request deleted.' : 'Asked to withdraw. The scheduler has to release the days.')
  }

  return (
    <li className="req-line">
      <span><b className="cap">{typeLabel(r.type)}</b> · {dayList(r.days)}</span>
      <span className={`status ${r.status} ${r.type}`}>{STATUS_TEXT[r.status]}{decidedBy && ` by ${decidedBy}`}</span>
      {kept.length > 0 && <span className="muted small">You're still on call {dayList(kept)}.</span>}
      {movedOn && <span className="muted small">{movedOn}.</span>}
      {r.type !== 'call' && givenUp.length > 0 && <span className="muted small">You took call {dayList(givenUp)}, so you're no longer off then.</span>}
      {r.decision_note && <span className="muted small">“{r.decision_note}”</span>}
      {canTakeBack && !asking && (
        <button className="link-btn" disabled={busy} onClick={() => (many ? setAsking(true) : takeBack())}>
          {pending ? 'Delete request' : 'Ask to withdraw'}
        </button>
      )}
      {asking && canTakeBack && (
        <div className="confirm" role="group" aria-label={pending ? 'Delete this request?' : 'Ask to withdraw this request?'}>
          <p>{pending ? 'Delete the whole request?' : 'Ask to withdraw the whole request?'} It covers {r.days.length} days: <b>{dayList(r.days)}</b>.</p>
          {finished.length > 0 && <p>You keep {dayList(finished)}, because that's already on the finished schedule. To give it up, offer a swap.</p>}
          {!pending && had.length > 0 && <p>You also keep {dayList(had)}, because you already had it before this request.</p>}
          <div className="btn-row">
            <button className="btn danger" disabled={busy} onClick={takeBack}>{pending ? `Delete all ${r.days.length} days` : 'Ask to withdraw'}</button>
            <button className="btn" autoFocus onClick={() => setAsking(false)}>Keep it</button>
          </div>
        </div>
      )}
      {swapOnly && <span className="muted small">{closed ? `The deadline was ${long(deadline)}.` : 'This is already on the finished schedule.'} Changes are swaps now.</span>}
    </li>
  )
}
