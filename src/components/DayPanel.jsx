import { useEffect, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { addDays, long, short, dayList, todayIso, packageFriday, daysDeadline, sentAt } from '../dates.js'
import { callBefore, postCallAfter, postCallText } from '../postCall.js'
import { daysGivenUp, daysOnCall, firstAsked, liveDays, requestClash } from '../timeOff.js'
import { daysBeingReleased } from '../vacation.js'
import { RequestChip } from './Chip.jsx'
import OwnRequest from './OwnRequest.jsx'
import DecidedRequest from './DecidedRequest.jsx'
import DecideRequest from './DecideRequest.jsx'
import SwapBox from './SwapBox.jsx'
import SwapOffer from './SwapOffer.jsx'
import VacationDays from './VacationDays.jsx'
import DayHistory from './DayHistory.jsx'
import { isOverruler, isScheduler, opensFor } from './Approvals.jsx'
import { typeLabel } from './Chip.jsx'

const REASON = { vacation: 'vacation', no_call: 'no call', blackout: 'weekend blocked by vacation' }

// What became of a request opened from an email's link (#6) or the Approvals page, when there's nothing to do with it
// here: someone else already decided it, or it was taken back. Null for one that's still waiting.
export function linkedStatus(r, data) {
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const whose = r.person_id === data.me?.id ? `Your ${typeLabel(r.type)} request` : `${ini(r.person_id)}'s ${typeLabel(r.type)} request`
  const when = r.decided_at ? ` on ${sentAt(r.decided_at)}` : ''
  if (r.status === 'withdrawn') {
    return r.decided_by ? `${whose} was withdrawn: ${ini(r.decided_by)} released the days${when}.` : `${whose} was withdrawn, so there's nothing to decide.`
  }
  const theirs = r.person_id === data.me?.id ? 'your' : `${ini(r.person_id)}'s`
  if (r.status === 'taken_back') { // #54
    return `${ini(r.taken_back_by)} took back ${dayList(r.days)} from ${theirs} vacation on ${sentAt(r.taken_back_at)}.${r.taken_back_note ? ` “${r.taken_back_note}”` : ''}`
  }
  if (r.status === 'approved' && r.put_back_by) return `${ini(r.put_back_by)} put back ${dayList(r.days)} of ${theirs} vacation.`
  if (['approved', 'denied'].includes(r.status) && r.decided_by) return `${whose} was ${r.status} by ${ini(r.decided_by)}${when}.`
  return null
}

// What's inside the day pop-up: who's on call, requests, who's off, and everything you can do with that day.
// `requestId` is the request whose tag was clicked (#44): a waiting one to decide, or a decided one to overrule, shown
// first. `onPick(id)` opens another request on this day, `next` is the next request waiting for you, `onOpen(id)` opens
// any request on the calendar, `onVacation(note)` starts asking for vacation with this day (#40), and `shown` is the days on the calendar page.
// `swapId` is a swap offer opened from My requests or its email (#75), shown first like a request; `onSwapDay(d)` opens it at
// its day in another month.
export default function DayPanel({ data, day, reload, onClose, preview, requestId = null, swapId = null, onSwapDay, onPick, next, onOpen, onVacation, openHistory, shown = [] }) {
  const [pkg, setPkg] = useState({ whole: [day], call: [day], no_call: [day] })
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [decided, setDecided] = useState(false) // the clicked request was just decided here
  const [ticking, setTicking] = useState(false) // choosing days of someone's vacation to take back or put back (#54)
  const doneRef = useRef(null)
  const resultRef = useRef(null)
  const focused = requestId ? data.requests.find((r) => r.id === requestId) : null
  const mode = decided ? null : opensFor(focused, data)
  const swap = swapId && !decided ? data.swaps.find((s) => s.id === swapId) : null
  const opened = requestId || swapId // what this day was opened for: its own buttons stay out of the way

  // The whole package this day goes with, and what a request from you would cover (public.request_covers: the same
  // rule that saves it). Asked again when the schedule changes, because who has which day decides it.
  useEffect(() => {
    let current = true
    Promise.all([
      rpc('package_days', { d: day, kind: 'call' }),
      rpc('request_covers', { p_type: 'call', p_start: day }),
      rpc('request_covers', { p_type: 'no_call', p_start: day }),
    ]).then(([whole, call, no_call]) => current && setPkg({ whole, call, no_call })).catch(() => {})
    return () => { current = false }
  }, [day, data])

  const initials = (id) => data.peopleById[id]?.initials ?? '?'
  const a = data.assignments[day]
  const hol = data.holidays[day]
  const reqs = data.activeRequests.filter((r) => r.days.includes(day))
  // Everyone off that day: time off, and whoever is post-call from the call before it (#62).
  const lastCall = callBefore(day, data.holidays)
  const postCallPerson = data.assignments[lastCall]?.person_id
  const off = [
    ...data.unavailable.filter((u) => u.day === day).map((u) => `${data.peopleById[u.person_id]?.initials ?? '?'} (${REASON[u.reason]})`),
    ...(postCallPerson && postCallPerson !== a?.person_id ? [`${data.peopleById[postCallPerson]?.initials ?? '?'} (post-call: on call ${short(lastCall)})`] : []),
  ]
  const deadline = daysDeadline([day], data)
  const friday = packageFriday(day, data.holidays)
  const passed = day < todayIso()
  // A weekend is named by its Friday, because that's the day that sets its deadline.
  const closing = friday ? `the weekend of ${short(friday)}` : 'this month'
  const open = todayIso() <= deadline
  const me = data.me
  const mine = me && a?.person_id === me.id
  const myRequests = me ? data.activeRequests.filter((r) => r.person_id === me.id) : []
  const mineHere = myRequests.filter((r) => r.days.includes(day))
  // Decided requests, denied ones too, for the people who can overrule them.
  const overrulable = isOverruler(data) ? data.requests.filter((r) =>
    ['approved', 'denied'].includes(r.status) && !(r.type === 'vacation' && r.status === 'approved') && r.person_id !== me.id && r.days.includes(day)).sort(firstAsked) : []
  const scheduler = me && isScheduler(data) // sees everyone's approved vacation in its own list, to take days back (#54)
  const othersHere = reqs.filter((r) => r.person_id !== me?.id && !overrulable.includes(r) && !(scheduler && r.type === 'vacation' && r.status === 'approved') && !daysGivenUp(data, r).includes(day))
  const alreadyDecided = overrulable.filter((r) => !(mode === 'overrule' && r.id === requestId))
  // While a request is open to decide or overrule, or vacation days are being ticked, your own request buttons stay out
  // of the way (#44, #54).
  const canRequest = me && open && mineHere.length === 0 && !opened && !ticking
  // Vacation has no deadline, and can start on a day of a vacation they already have, to add days to it (#40). A day they
  // have call or another request on needs that taken care of first; for an approved call, asking to withdraw it is enough.
  const releasing = me ? daysBeingReleased(data, me.id).includes(day) : false
  const hereNow = mineHere.filter((r) => liveDays(data, r).includes(day))
  const onVacationNow = hereNow.some((r) => r.type === 'vacation')
  const inTheWay = hereNow.some((r) => r.type !== 'vacation') && !releasing
  // What to do about it first, when it's something they haven't done already.
  const callHere = hereNow.find((r) => r.type === 'call' && r.status === 'approved')
  const firstThis = !me || passed || opened || releasing ? ''
    : callHere && a?.source === 'committed' && todayIso() <= daysDeadline(callHere.days, data)
      ? 'To ask for vacation on this day, ask to withdraw this call first, or swap it. Once you have, Request vacation shows here.'
      : mine ? 'To ask for vacation on this day, swap this call with someone first.'
        : hereNow.some((r) => r.type !== 'vacation' && r.status !== 'withdrawal_pending') ? 'To ask for something else on this day, take this request back first.' : ''
  const canVacation = me && !passed && !opened && !ticking && !inTheWay && (!mine || releasing)
  const covers = (type) => pkg[type]
  // A Monday before that someone else has: they keep it, and a call request covers the other days.
  const kept = pkg.call.length > 1 ? pkg.whole.filter((d) => !pkg.call.includes(d) && data.assignments[d]) : []
  // A Monday or Thursday whose weekend someone else has: a call request is just that day.
  const leftover = pkg.whole.length > 1 && pkg.call.length === 1 && friday
  const weekendHas = [...new Set([0, 1, 2].map((k) => data.assignments[addDays(friday ?? day, k)]?.person_id).filter(Boolean))].map(initials).join(' and ')
  // Package days you already have another request for (one per day). The database refuses these, so say so up front.
  const clash = (type) => (me ? requestClash(data, me.id, type, covers(type)) : [])
  const callClash = clash('call')
  const noCallClash = clash('no_call')
  const onCallThen = me ? daysOnCall(data, me.id, covers('no_call')) : []

  // #35: a day someone else holds is theirs. A call request can't include it: getting it is a swap with them.
  const heldByOthers = me ? covers('call').filter((d) => data.assignments[d] && data.assignments[d].person_id !== me.id) : []
  const holders = [...new Set(heldByOthers.map((d) => data.assignments[d].person_id))] // not Object.groupBy: older iPhones lack it
  const heldText = holders.map((id) => `${initials(id)} already has ${dayList(heldByOthers.filter((d) => data.assignments[d].person_id === id))}`).join('; ')
  // Post-call (#62): you can ask for call next to a call of your own. This says so first, and the scheduler sees a note.
  const postCall = me && heldByOthers.length === 0 ? postCallAfter(data, me.id, covers('call')) : []

  // Whoever has this day, you included: it can be swapped up to the day itself, after the deadline too.
  const holder = me && a && !passed && !opened && !ticking ? a.person_id : null

  // The button just used is often gone by now, so hand keyboard users the Done button.
  // In a tall pop-up, what happened can land below the part that shows, so bring it into view.
  useEffect(() => {
    if (msg?.ok) doneRef.current?.focus({ preventScroll: true })
    if (msg && !msg.top) resultRef.current?.scrollIntoView({ block: 'nearest' })
  }, [msg])

  // `okText` says what happened: words, or a function of what the database answered.
  // `decision` is true for deciding or overruling the clicked request: its result then shows at the top.
  async function act(fn, okText, decision = false) {
    setBusy(true)
    setMsg(null)
    try {
      const result = await fn()
      setNote('')
      if (decision) setDecided(true)
      await reload()
      setMsg({ ok: true, text: typeof okText === 'function' ? okText(result) : okText, top: decision })
    } catch (e) {
      setMsg({ ok: false, text: e.message, top: decision })
      await reload().catch(() => {}) // someone else may have decided it in the meantime
    }
    setBusy(false)
  }

  const request = (type) => act(() => rpc('submit_request', { p_type: type, p_start: day, p_note: note || null }),
    type === 'call' ? 'Call request sent to the scheduler.' : 'No-call request sent to the scheduler.')

  const noteField = (
    <label className="small">Note (optional)
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. conference" />
    </label>
  )

  const nextUp = next && !swapId && next.id !== requestId ? next : null
  const result = msg && (
    <div ref={resultRef} className={msg.top ? 'result top' : 'result'}>
      <p className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>
      {msg.ok && (
        <div className="btn-row">
          {msg.top && nextUp && (
            <button ref={doneRef} className="btn primary" onClick={() => onOpen(nextUp.id)}>
              Next: {initials(nextUp.person_id)} {nextUp.status === 'withdrawal_pending' ? 'withdraw ' : ''}{typeLabel(nextUp.type)} {short(nextUp.days[0])} →</button>
          )}
          <button ref={msg.top && nextUp ? undefined : doneRef} className="btn" onClick={onClose}>Done</button>
        </div>
      )}
    </div>
  )

  return (
    <div className="day-panel">
      <div className="card-head">
        <h2>{long(day)}</h2>
        <button className="close-btn" onClick={onClose}><span aria-hidden="true">✕</span> Close</button>
      </div>
      {hol && <p className="hol-line">{hol.name}</p>}
      {msg?.top && result}
      {mode === 'decide' && <DecideRequest key={focused.id + focused.status} request={focused} data={data} run={act} busy={busy} preview={preview} shown={shown} />}
      {swap && <SwapOffer swap={swap} data={data} day={day} run={act} busy={busy} preview={preview} shown={shown} onDay={onSwapDay} />}
      {mode === 'overrule' && (
        <section className="decide" aria-label={`${initials(focused.person_id)} ${typeLabel(focused.type)} request`}>
          <ul className="plain">
            <DecidedRequest key={focused.id + focused.status} request={focused} data={data} run={(fn, text) => act(fn, text, true)} busy={busy} preview={preview} startAsking />
          </ul>
        </section>
      )}
      {focused && !mode && !decided && linkedStatus(focused, data) && <p className="linked-status" role="status">{linkedStatus(focused, data)}</p>}
      <div className="facts">
        <div><span className="muted">On call:</span> {a ? <b>{initials(a.person_id)}</b> : <i className="muted">Open</i>}
          {a && <span className="muted small"> ({a.source === 'confirmed' ? 'confirmed' : 'committed'})</span>}</div>
        {othersHere.length > 0 && (
          <div className="row-wrap"><span className="muted">Requests:</span>
            {othersHere.map((r) => (opensFor(r, data) && r.id !== requestId
              ? <button key={r.id} className="chip-btn" onClick={() => onPick(r.id)} aria-label={`Open ${initials(r.person_id)} ${typeLabel(r.type)} request`}>
                  <RequestChip request={r} initials={initials(r.person_id)} /></button>
              : <RequestChip key={r.id} request={r} initials={initials(r.person_id)} />))}</div>
        )}
        {off.length > 0 && (
          <div><span className="muted">Off:</span> {off.join(', ')}</div>
        )}
        {canRequest && heldByOthers.length === 0 && pkg.whole.length > 1 && (leftover
          ? <div className="muted small">{weekendHas} {weekendHas.includes(' and ') ? 'have' : 'has'} the weekend of {short(friday)}, so a call request here is just {short(day)}.</div>
          : <div className="muted small">A call request here covers {dayList(covers('call'))}.{kept.map((d) => ` ${initials(data.assignments[d].person_id)} already has ${short(d)} and keeps it.`)}</div>)}
        {canRequest && pkg.whole.length > 1 && <div className="muted small">A no-call request covers {dayList(covers('no_call'))}.</div>}
      </div>

      {alreadyDecided.length > 0 && (
        <div className="mine-box">
          <h3>Already decided</h3>
          <ul className="plain">
            {alreadyDecided.map((r) => <DecidedRequest key={r.id + r.status} request={r} data={data} run={act} busy={busy} preview={preview} />)}
          </ul>
        </div>
      )}

      {scheduler && <VacationDays data={data} day={day} act={act} busy={busy} preview={preview} onAsking={setTicking} />}

      {mineHere.length > 0 && (
        <div className="mine-box">
          <h3>{mineHere.length > 1 ? 'Your requests' : 'Your request'}</h3>
          <ul className="plain">
            {mineHere.map((r) => <OwnRequest key={r.id} request={r} data={data} run={act} busy={busy} day={day} />)}
          </ul>
        </div>
      )}

      {canRequest && (
        <>
          {noteField}
          <div className="btn-row">
            {heldByOthers.length === 0 && <button className="btn primary" disabled={busy || callClash.length > 0} onClick={() => request('call')}>Request call</button>}
            <button className="btn" disabled={busy || noCallClash.length > 0 || onCallThen.length > 0} onClick={() => request('no_call')}>Request no call</button>
          </div>
          {heldByOthers.length > 0 && (
            <p className="small held">{heldText}. A day someone already has can't be requested.
              {holder ? ` To get it, swap with ${initials(holder)}.` : ' To get one, click it and swap with whoever has it.'}</p>
          )}
          {callClash.length > 0 && heldByOthers.length === 0 && <p className="small">You can't request call here because it would include {dayList(callClash)}, which you already have a request for.</p>}
          {postCall.length > 0 && callClash.length === 0 && <p className="small">{postCallText(postCall)}. You can still ask for call, and the scheduler sees this too.</p>}
          {noCallClash.length > 0 && <p className="small">You can't request no call here because it would include {dayList(noCallClash)}, which you already have a request for.</p>}
          {onCallThen.length > 0 && <p className="small">To request no call here, swap your call on {dayList(onCallThen)} with someone first.</p>}
          <p className="muted small">Requests for {closing} close {long(deadline)}.</p>
        </>
      )}
      {firstThis && <p className="muted small">{firstThis}</p>}
      {canVacation && (
        <div className="btn-row"><button className="btn" disabled={busy} onClick={() => onVacation(note)}>{onVacationNow ? 'Add vacation days' : 'Request vacation'}</button></div>
      )}
      {passed && <p className="muted small">This day has passed, so nothing on it can change. What's past is past.</p>}
      {me && !open && !mine && !passed && <p className="muted small">Requests for {closing} closed {long(deadline)}. Changes to call now happen through swaps.</p>}

      {holder && <SwapBox key={`${day} ${holder}`} data={data} day={day} holder={holder} pkg={pkg.whole} note={note} noteField={!canRequest && noteField} busy={busy} act={act} />}

      {msg && !msg.top && result}
      <DayHistory data={data} day={day} openHistory={openHistory} />
    </div>
  )
}
