import { useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, daysBetween, todayIso } from '../dates.js'
import { daysOff, daysOffText, daysOnCall, newlyBlocked, requestClash } from '../timeOff.js'
import { postCallAfter, postCallText } from '../postCall.js'
import { SWAP_NAMES, swapKind, swapMoves } from '../swaps.js'
import OwnRequest from './OwnRequest.jsx'

function VacationForm({ data, reload }) {
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const days = daysBetween(start, end || start)
  // Weekends around full weeks off, counting the vacation you already have (#27).
  const blocked = newlyBlocked(data, data.me.id, days)
  // The database refuses each of these, so say so first: call to swap first, days that have passed (#41), and days
  // you already have another request for (one per day, #48).
  const onCall = daysOnCall(data, data.me.id, [...days, ...blocked])
  const passed = days.filter((d) => d < todayIso())
  const clash = requestClash(data, data.me.id, 'vacation', days)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      await rpc('submit_request', { p_type: 'vacation', p_start: start, p_end: end || start, p_note: note || null })
      setMsg({ ok: true, text: 'Vacation request sent.' })
      setStart(''); setEnd(''); setNote('')
      await reload()
    } catch (err) {
      setMsg({ ok: false, text: err.message })
    }
    setBusy(false)
  }

  return (
    <form className="card" onSubmit={submit}>
      <h2>Request vacation</h2>
      <div className="row-wrap">
        <label className="small">First day off<input type="date" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="small">Last day off<input type="date" min={start} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      <label className="small">Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
      {blocked.length > 0 && <p className="muted small">Full weeks off also keep you off call on {dayList(blocked)}.</p>}
      {passed.length > 0 && <p className="heads-up">{dayList(passed)} already passed. Pick days from today on.</p>}
      {clash.length > 0 && <p className="heads-up">You already have a request that includes {dayList(clash)}. Delete or withdraw that one first, then ask for the vacation.</p>}
      {onCall.length > 0 && <p className="heads-up">You're on call {dayList(onCall)}. Swap that call with someone first, then ask for the time off. To offer a swap, click the day on the calendar.</p>}
      <div className="btn-row"><button className="btn primary" disabled={busy || !start || onCall.length + passed.length + clash.length > 0}>Send request</button></div>
      {msg && <p className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>}
    </form>
  )
}

// Which of the three kinds of swap this is, and who ends up with what (#36).
const SwapName = ({ swap: s }) => <span className="status">{SWAP_NAMES[swapKind(s.give_days, s.take_days)]}</span>
const movesOf = (data, s) => swapMoves(data, { from: s.from_person, to: s.to_person, give: s.give_days, take: s.take_days })

// A swap someone offered you. If you're off on one of the days, it says what you'd give up, and confirming
// sends those days along: the database refuses a confirmation that leaves one out.
function IncomingSwap({ swap: s, data, run, busy }) {
  const kind = swapKind(s.give_days, s.take_days)
  const from = data.peopleById[s.from_person]?.initials
  const off = daysOff(data, data.me.id, s.give_days)
  const passed = [...s.give_days, ...s.take_days].filter((d) => d < todayIso()) // what's past is past (#41)
  const postCall = postCallText(postCallAfter(data, data.me.id, s.give_days, s.take_days)) // a warning (#60)
  const answer = (accept) => run(() => rpc('respond_swap', {
    p_id: s.id, p_accept: accept, ...(accept && off.length > 0 && { p_give_up: off }),
  }))
  return (
    <li className="swap-offer">
      <SwapName swap={s} />{' '}
      {{
        give: <>{from} asks you to take {dayList(s.give_days)}</>,
        ask: <>{from} asks you for {dayList(s.take_days)}</>,
        trade: <>{from} offers you a trade. <b>{movesOf(data, s)}</b></>,
      }[kind]}
      {s.note && <span className="muted"> · “{s.note}”</span>}
      {passed.length > 0 && <p className="heads-up">{dayList(passed)} already passed, so this swap can't go through. Decline it.</p>}
      {off.length > 0 && passed.length === 0 && (
        <p className="heads-up">You're {daysOffText(data, data.me.id, s.give_days)}. If you confirm, you're on call {dayList(off)} and no longer off then. The rest of your time off stays.</p>
      )}
      {postCall && passed.length === 0 && <p className="heads-up">If you confirm: {postCall[0].toLowerCase() + postCall.slice(1)}. You can still confirm if that's what you want.</p>}
      <div className="btn-row">
        <button className="btn primary" disabled={busy || passed.length > 0} onClick={() => answer(true)}>{off.length > 0 ? `Give up ${dayList(off)} and confirm` : kind === 'trade' ? 'Confirm trade' : 'Confirm swap'}</button>
        <button className="btn" disabled={busy} onClick={() => answer(false)}>Decline</button>
      </div>
    </li>
  )
}

export default function MyRequests({ data, reload }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (!data.me) return <p className="muted">Your sign-in isn't linked to a call taker yet.</p>
  const ini = (id) => data.peopleById[id]?.initials
  const mine = data.requests.filter((r) => r.person_id === data.me.id)
  const incoming = data.swaps.filter((s) => s.to_person === data.me.id && s.status === 'proposed')
  const outgoing = data.swaps.filter((s) => s.from_person === data.me.id && s.status === 'proposed')

  const run = async (fn) => {
    setErr('')
    setBusy(true)
    try { await fn() } catch (e) { setErr(e.message) }
    await reload() // after a refusal too, so the page shows whatever caused it
    setBusy(false)
  }

  return (
    <div className="stack narrow">
      <h1 className="month-title">My requests</h1>
      {err && <p className="error" role="alert">{err}</p>}

      {(incoming.length > 0 || outgoing.length > 0) && (
        <div className="card">
          <h2>Swaps</h2>
          <ul className="plain">
            {incoming.map((s) => <IncomingSwap key={s.id} swap={s} data={data} run={run} busy={busy} />)}
            {outgoing.map((s) => (
              <li key={s.id}>
                <SwapName swap={s} /> Waiting for {ini(s.to_person)} to confirm. {movesOf(data, s)}
                <button className="link-btn" onClick={() => run(() => rpc('cancel_swap', { p_id: s.id }))}>Cancel</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <VacationForm data={data} reload={reload} />

      <div className="card">
        <h2>Call, no-call and vacation requests</h2>
        {mine.length === 0 ? <p className="muted small">No requests yet. Click a day on the calendar to request call or no call.</p> : (
          <ul className="plain">
            {mine.map((r) => <OwnRequest key={r.id} request={r} data={data} run={run} busy={busy} />)}
          </ul>
        )}
      </div>
    </div>
  )
}
