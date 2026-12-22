import { useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, todayIso } from '../dates.js'
import { daysOff, daysOffText } from '../timeOff.js'
import { postCallAfter, postCallText } from '../postCall.js'
import { SWAP_NAMES, swapKind, swapMoves } from '../swaps.js'
import OwnRequest from './OwnRequest.jsx'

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
  const postCall = postCallText(postCallAfter(data, data.me.id, s.give_days, s.take_days)) // a warning (#60, #62)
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

      <div className="card">
        <h2>Call, no-call and vacation requests</h2>
        <p className="muted small">{mine.length === 0 ? 'No requests yet. ' : ''}To ask for call, no call or vacation, click a day on the calendar. To give back one vacation day, click that day there.</p>
        {mine.length > 0 && (
          <ul className="plain">
            {mine.map((r) => <OwnRequest key={r.id} request={r} data={data} run={run} busy={busy} />)}
          </ul>
        )}
      </div>
    </div>
  )
}
