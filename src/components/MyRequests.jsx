import { useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, sentAt, todayIso } from '../dates.js'
import { SWAP_NAMES, movesOf, swapDays, swapKind } from '../swaps.js'
import OwnRequest from './OwnRequest.jsx'

// A swap still waiting for an answer, or the answer to one you offered: which of the three kinds it is, who takes what (#36), and a button that opens it on
// the calendar. Confirming and declining happen there (#75), next to its warnings: see SwapOffer.jsx. `children` is
// anything else you can do with it here.
function Offer({ swap: s, data, openSwap, children }) {
  const mine = s.from_person === data.me.id
  const who = data.peopleById[mine ? s.to_person : s.from_person]?.initials
  const kind = swapKind(s.give_days, s.take_days)
  const moves = movesOf(data, s)
  return (
    <li className="swap-offer">
      <span className="status">{SWAP_NAMES[kind]}</span>{' '}
      {s.status !== 'proposed' ? <>{who} {s.status} your {kind === 'trade' ? 'trade' : 'swap'}, {sentAt(s.responded_at)}. {s.status === 'declined' && 'The offer was: '}<b>{moves}</b></>
        : mine ? <>Waiting for {who} to confirm. {moves}</>
        : kind === 'give' ? <>{who} asks you to take {dayList(s.give_days)}</>
          : kind === 'ask' ? <>{who} asks you for {dayList(s.take_days)}</>
            : <>{who} offers you a trade. <b>{moves}</b></>}
      {s.note && <span className="muted"> · “{s.note}”</span>}
      <div className="btn-row">
        <button className="btn" onClick={() => openSwap(s.id)}
          aria-label={`Show ${kind === 'trade' ? 'trade' : 'swap'} with ${who} ${dayList(swapDays(s))} on the calendar`}>Show on calendar</button>
        {children}
      </div>
    </li>
  )
}

export default function MyRequests({ data, reload, openSwap }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  if (!data.me) return <p className="muted">Your sign-in isn't linked to a call taker yet.</p>
  const mine = data.requests.filter((r) => r.person_id === data.me.id)
  const incoming = data.swaps.filter((s) => s.to_person === data.me.id && s.status === 'proposed')
  const outgoing = data.swaps.filter((s) => s.from_person === data.me.id && s.status === 'proposed')
  // How your offers were answered (#75): each stays until you acknowledge it, or its last day has passed.
  const answers = data.swaps.filter((s) => s.from_person === data.me.id && ['confirmed', 'declined'].includes(s.status)
    && !s.acknowledged_at && swapDays(s).at(-1) >= todayIso())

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

      {incoming.length + answers.length + outgoing.length > 0 && (
        <div className="card">
          <h2>Swaps</h2>
          {incoming.length > 0 && <p className="muted small">Open an offer on the calendar to confirm or decline it.</p>}
          <ul className="plain">
            {incoming.map((s) => <Offer key={s.id} swap={s} data={data} openSwap={openSwap} />)}
            {answers.map((s) => (
              <Offer key={s.id} swap={s} data={data} openSwap={openSwap}>
                <button className="link-btn" disabled={busy} onClick={() => run(() => rpc('acknowledge_swap', { p_id: s.id }))}>Acknowledge</button>
              </Offer>
            ))}
            {outgoing.map((s) => (
              <Offer key={s.id} swap={s} data={data} openSwap={openSwap}>
                <button className="link-btn" disabled={busy} onClick={() => run(() => rpc('cancel_swap', { p_id: s.id }))}>Cancel</button>
              </Offer>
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
