import { useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, long, short, todayIso, daysDeadline } from '../dates.js'
import { daysGivenUp, liveDays, takingBack, whoHasNow } from '../timeOff.js'
import { weekendsOpened } from '../vacation.js'
import { typeLabel, STATUS_TEXT } from './Chip.jsx'

// One of your own requests, with the button to take it back. Shared by the day pop-up and My requests,
// so both use the same words and the same rules (which withdraw_request in the database enforces).
// `run(fn, okText)` runs the change, reloads the data and shows any error.
// `day` is the day whose pop-up it's in: an approved vacation can then give back just that day (#40).
export default function OwnRequest({ request: r, data, run, busy, day = null }) {
  if (r.type === 'vacation' && r.status === 'approved') return <ApprovedVacation request={r} data={data} run={run} busy={busy} day={day} />
  return <Request request={r} data={data} run={run} busy={busy} />
}

// An approved vacation. Giving back one day makes that day a request of its own, so the scheduler decides each day
// separately; the rest stays as it is.
function ApprovedVacation({ request: r, data, run, busy, day }) {
  const [asking, setAsking] = useState(null) // the days being asked about
  const left = liveDays(data, r).filter((d) => d >= todayIso())
  const givenUp = daysGivenUp(data, r)
  const one = day && left.includes(day) && left.length > 1 ? [day] : null
  const opens = asking ? weekendsOpened(data, r.person_id, asking) : []
  const giveBack = () => {
    setAsking(null)
    run(() => (asking.length === 1 ? rpc('give_back_day', { p_id: r.id, p_day: asking[0] }) : rpc('withdraw_request', { p_id: r.id })),
    `Asked to give back ${dayList(asking)}. You stay off until a scheduler releases ${asking.length > 1 ? 'the days' : 'it'}.`)
  }
  return (
    <li className="req-line">
      <span><b className="cap">vacation</b> · {dayList(r.days)}</span>
      <span className="status approved vacation">{STATUS_TEXT.approved}{r.decided_by && ` by ${data.peopleById[r.decided_by]?.initials}`}</span>
      {r.put_back_by && <span className="muted small">Put back by {data.peopleById[r.put_back_by]?.initials}.</span>}
      {givenUp.length > 0 && <span className="muted small">You took call {dayList(givenUp)}, so you're no longer off then.</span>}
      {r.decision_note && <span className="muted small">“{r.decision_note}”</span>}
      {!asking && one && <button className="link-btn" disabled={busy} onClick={() => setAsking(one)}>Give back {short(day)}</button>}
      {!asking && left.length > 0 && (
        <button className="link-btn" disabled={busy} onClick={() => setAsking(left)}>{left.length > 1 ? `Give back all ${left.length} days` : `Give back ${short(left[0])}`}</button>
      )}
      {asking && (
        <div className="confirm" role="group" aria-label={`Give back ${dayList(asking)}?`}>
          <p>Give back <b>{dayList(asking)}</b>? {asking.length < left.length ? 'The rest of your vacation stays. ' : ''}A scheduler has to release {asking.length > 1 ? 'the days' : 'it'} first.</p>
          {opens.length > 0 && <p>You could be put on call again {dayList(opens)} too.</p>}
          <div className="btn-row">
            <button className="btn danger" disabled={busy} onClick={giveBack}>Give back {asking.length > 1 ? `${asking.length} days` : short(asking[0])}</button>
            <button className="btn" autoFocus onClick={() => setAsking(null)}>Keep it</button>
          </div>
        </div>
      )}
    </li>
  )
}

function Request({ request: r, data, run, busy }) {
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
  const taken = r.status === 'taken_back' // days a scheduler took back from an approved vacation (#54)
  const decidedBy = (taken || ['approved', 'denied'].includes(r.status)) && data.peopleById[taken ? r.taken_back_by : r.decided_by]?.initials
  const theirNote = taken ? r.taken_back_note : r.decision_note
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
      {theirNote && <span className="muted small">“{theirNote}”</span>}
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
