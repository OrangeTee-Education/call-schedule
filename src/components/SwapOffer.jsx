import { useEffect, useLayoutEffect, useRef } from 'react'
import { rpc } from '../supabase.js'
import { dayList, monthName, sentAt, todayIso } from '../dates.js'
import { daysOff, daysOffText } from '../timeOff.js'
import { postCallAfter, postCallText } from '../postCall.js'
import { SWAP_NAMES, movesOf, stillOpen, swapDays, swapKind } from '../swaps.js'

// A swap offer opened on the calendar (#75), from My requests or a swap email: who takes what, what to know first, and
// Confirm and Decline for the person it was offered to. Everyone else sees who it's waiting for, or how it ended.
// Its days stay outlined on the calendar while this is open (`preview`). `day` is the day whose pop-up this is,
// `shown` the days on the calendar page, and `onDay(d)` opens the offer at a day in another month.
// public.respond_swap in the database enforces every rule.
export default function SwapOffer({ swap: s, data, day, run, busy, preview, shown, onDay }) {
  const ref = useRef(null)
  // Keyboard users land on the offer, so the next Tab reaches its buttons.
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  const days = swapDays(s)
  const key = days.join()
  useLayoutEffect(() => {
    preview(key.split(','))
    return () => preview([])
  }, [key, preview])

  const me = data.me.id
  const kind = swapKind(s.give_days, s.take_days)
  const what = kind === 'trade' ? 'trade' : 'swap'
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const from = s.from_person === me ? 'You' : ini(s.from_person)
  const to = s.to_person === me ? 'you' : ini(s.to_person)
  const To = s.to_person === me ? 'You' : to
  const moves = movesOf(data, s)

  // The offer's days in other months. In late January, some of February is on the page too, in gray.
  const elsewhere = {}
  for (const d of days.filter((x) => x.slice(0, 7) !== day.slice(0, 7))) (elsewhere[d.slice(0, 7)] ??= []).push(d)

  const waiting = s.status === 'proposed'
  const passed = days.filter((d) => d < todayIso()) // what's past is past (#41)
  const mineToAnswer = waiting && s.to_person === me
  // If you're off on one of the days, it says what you'd give up, and confirming sends those days along: the database
  // refuses a confirmation that leaves one out.
  const off = mineToAnswer ? daysOff(data, me, s.give_days) : []
  const postCall = mineToAnswer ? postCallText(postCallAfter(data, me, s.give_days, s.take_days)) : '' // a warning (#60, #62)
  const answer = (accept) => run(() => rpc('respond_swap', {
    p_id: s.id, p_accept: accept, ...(accept && off.length > 0 && { p_give_up: off }),
  }), accept ? `Confirmed. ${moves}` : 'Declined. Nothing changed on the schedule.', true)

  const when = s.responded_at ? ` on ${sentAt(s.responded_at)}` : ''
  const ended = {
    confirmed: `${To} confirmed this ${what}${when}.`,
    declined: `${To} declined this ${what}${when}. Nothing changed on the schedule.`,
    cancelled: `${from} cancelled this offer${when}. Nothing changed on the schedule.`,
  }[s.status]

  return (
    <section className="decide" ref={ref} tabIndex={-1} aria-label={`${SWAP_NAMES[kind]}: ${ini(s.from_person)} and ${ini(s.to_person)}`}>
      <h3>{kind === 'trade' ? `${from} offered ${to} a trade` : kind === 'give' ? `${from} asked ${to} to take ${dayList(s.give_days)}` : `${from} asked ${to} for ${dayList(s.take_days)}`}</h3>
      {ended && <p className="linked-status" role="status">{ended}</p>}
      <p>{ended && s.status !== 'confirmed' && 'The offer was: '}<b>{moves}</b></p>
      {Object.entries(elsewhere).map(([m, list]) => {
        const name = monthName(Number(m.slice(0, 4)), Number(m.slice(5)) - 1).split(' ')[0]
        return (
          <div key={m} className="other-month">
            <p className="small">{dayList(list)} {list.length > 1 ? 'are' : 'is'} in {name}{list.some((d) => !shown.includes(d)) && ', not on this page'}.</p>
            <button className="btn" onClick={() => onDay(list[0])}>Show {name}</button>
          </div>
        )
      })}
      <p className="small">Sent {sentAt(s.created_at)}</p>
      {s.note && <p className="muted">“{s.note}”</p>}
      {waiting && passed.length > 0 && <p className="heads-up">{dayList(passed)} already passed, so this swap can't go through.{mineToAnswer && ' Decline it.'}</p>}
      {off.length > 0 && passed.length === 0 && (
        <p className="heads-up">You're {daysOffText(data, me, s.give_days)}. If you confirm, you're on call {dayList(off)} and no longer off then. The rest of your time off stays.</p>
      )}
      {postCall && passed.length === 0 && <p className="heads-up">If you confirm: {postCall[0].toLowerCase() + postCall.slice(1)}. You can still confirm if that's what you want.</p>}
      {mineToAnswer && (
        <div className="btn-row">
          <button className="btn primary" disabled={busy || passed.length > 0} onClick={() => answer(true)}>{off.length > 0 ? `Give up ${dayList(off)} and confirm` : `Confirm ${what}`}</button>
          <button className="btn" disabled={busy} onClick={() => answer(false)}>Decline</button>
        </div>
      )}
      {waiting && !mineToAnswer && <p className="small">Waiting for {to} to confirm or decline.{s.from_person === me && stillOpen(s) && ' To take it back, cancel it on My requests.'}</p>}
    </section>
  )
}
