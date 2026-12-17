import { useEffect, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { long, short, dayList, todayIso, blockFriday, daysDeadline } from '../dates.js'
import { daysGivenUp, daysOff, daysOffText, daysOnCall, takenMonday } from '../timeOff.js'
import { RequestChip } from './Chip.jsx'
import OwnRequest from './OwnRequest.jsx'
import DecidedRequest from './DecidedRequest.jsx'
import { isOverruler } from './Approvals.jsx'

const REASON = { vacation: 'vacation', no_call: 'no call', blackout: 'weekend blocked by vacation' }

// What's inside the day pop-up: who's on call, requests, who's off, and everything you can do with that day.
export default function DayPanel({ data, day, reload, onClose, preview }) {
  const [pkg, setPkg] = useState({ call: [day], no_call: [day] })
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [swapTo, setSwapTo] = useState('')
  const [swapScope, setSwapScope] = useState('day')
  const doneRef = useRef(null)

  useEffect(() => {
    Promise.all([
      rpc('package_days', { d: day, kind: 'call' }),
      rpc('package_days', { d: day, kind: 'no_call' }),
    ]).then(([call, no_call]) => setPkg({ call, no_call })).catch(() => {})
  }, [day])

  const initials = (id) => data.peopleById[id]?.initials ?? '?'
  const a = data.assignments[day]
  const hol = data.holidays[day]
  const reqs = data.activeRequests.filter((r) => r.days.includes(day))
  const off = data.unavailable.filter((u) => u.day === day)
  const deadline = daysDeadline([day], data)
  const friday = blockFriday(day, data.holidays)
  // A weekend is named by its Friday, because that's the day that sets its deadline.
  const closing = friday ? `the weekend of ${short(friday)}` : 'this month'
  const open = todayIso() <= deadline
  const me = data.me
  const mine = me && a?.person_id === me.id
  const myRequests = me ? data.activeRequests.filter((r) => r.person_id === me.id) : []
  const mineHere = myRequests.filter((r) => r.days.includes(day))
  // Decided requests, denied ones too, for the people who can overrule them.
  const decided = isOverruler(data) ? data.requests.filter((r) =>
    ['approved', 'denied'].includes(r.status) && r.person_id !== me.id && r.days.includes(day)) : []
  const othersHere = reqs.filter((r) => r.person_id !== me?.id && !decided.includes(r) && !daysGivenUp(data, r).includes(day))
  const canRequest = me && open && mineHere.length === 0
  // If someone already has the Monday before, they keep it, so a call request covers the other days.
  const monday = me ? takenMonday(data, me.id, pkg.call) : null
  const covers = (type) => (type === 'call' ? pkg.call.filter((d) => d !== monday) : pkg[type])
  // Package days you already have another request for. The database refuses these, so say so up front.
  const clash = (type) => covers(type).filter((d) => myRequests.some((r) => r.days.includes(d)))
  const callClash = clash('call')
  const noCallClash = clash('no_call')
  const onCallThen = me ? daysOnCall(data, me.id, covers('no_call')) : []
  const myPackageDays = pkg.call.filter((d) => data.assignments[d]?.person_id === me?.id)

  const swapDays = swapScope === 'day' ? [day] : myPackageDays
  const swapOff = swapTo ? daysOffText(data, swapTo, swapDays) : ''

  // The button just used is often gone by now, so hand keyboard users the Done button.
  useEffect(() => { if (msg?.ok) doneRef.current?.focus({ preventScroll: true }) }, [msg])

  async function act(fn, okText) {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      setNote('')
      await reload()
      setMsg({ ok: true, text: okText })
    } catch (e) {
      setMsg({ ok: false, text: e.message })
    }
    setBusy(false)
  }

  const request = (type) => act(() => rpc('submit_request', { p_type: type, p_start: day, p_note: note || null }),
    type === 'call' ? 'Call request sent to the scheduler.' : 'No-call request sent to the scheduler.')

  const swap = () => act(() => rpc('propose_swap', {
    p_to: swapTo,
    p_give: swapDays,
    p_take: [],
    p_note: note || null,
  }), `Swap offered to ${initials(swapTo)}. It takes effect when they confirm.`)

  const noteField = (
    <label className="small">Note (optional)
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. conference" />
    </label>
  )

  return (
    <div className="day-panel">
      <div className="card-head">
        <h2>{long(day)}</h2>
        <button className="close-btn" onClick={onClose}><span aria-hidden="true">✕</span> Close</button>
      </div>
      {hol && <p className="hol-line">{hol.name}</p>}
      <div className="facts">
        <div><span className="muted">On call:</span> {a ? <b>{initials(a.person_id)}</b> : <i className="muted">Open</i>}
          {a && <span className="muted small"> ({a.source === 'confirmed' ? 'confirmed' : 'committed'})</span>}</div>
        {othersHere.length > 0 && (
          <div className="row-wrap"><span className="muted">Requests:</span>
            {othersHere.map((r) => <RequestChip key={r.id} request={r} initials={initials(r.person_id)} />)}</div>
        )}
        {off.length > 0 && (
          <div><span className="muted">Off:</span> {off.map((u) => `${initials(u.person_id)} (${REASON[u.reason]})`).join(', ')}</div>
        )}
        {canRequest && pkg.call.length > 1 && <div className="muted small">A call request here covers {dayList(covers('call'))}.{monday && ` ${initials(data.assignments[monday].person_id)} already has ${short(monday)} and keeps it.`}</div>}
        {canRequest && pkg.call.length > 1 && <div className="muted small">A no-call request covers {dayList(covers('no_call'))}.</div>}
      </div>

      {decided.length > 0 && (
        <div className="mine-box">
          <h3>Already decided</h3>
          <ul className="plain">
            {decided.map((r) => <DecidedRequest key={r.id + r.status} request={r} data={data} run={act} busy={busy} preview={preview} />)}
          </ul>
        </div>
      )}

      {mineHere.length > 0 && (
        <div className="mine-box">
          <h3>{mineHere.length > 1 ? 'Your requests' : 'Your request'}</h3>
          <ul className="plain">
            {mineHere.map((r) => <OwnRequest key={r.id} request={r} data={data} run={act} busy={busy} />)}
          </ul>
          {open && <p className="muted small">To ask for something else on this day, take this request back first.</p>}
        </div>
      )}

      {canRequest && (
        <>
          {noteField}
          <div className="btn-row">
            <button className="btn primary" disabled={busy || callClash.length > 0} onClick={() => request('call')}>Request call</button>
            <button className="btn" disabled={busy || noCallClash.length > 0 || onCallThen.length > 0} onClick={() => request('no_call')}>Request no call</button>
          </div>
          {callClash.length > 0 && <p className="small">You can't request call here because it would include {dayList(callClash)}, which you already have a request for.</p>}
          {noCallClash.length > 0 && <p className="small">You can't request no call here because it would include {dayList(noCallClash)}, which you already have a request for.</p>}
          {onCallThen.length > 0 && <p className="small">To request no call here, swap your call on {dayList(onCallThen)} with someone first.</p>}
          <p className="muted small">Requests for {closing} close {long(deadline)}.</p>
        </>
      )}
      {me && !open && !mine && <p className="muted small">Requests for {closing} closed {long(deadline)}. Changes now happen through swaps.</p>}

      {mine && (
        <div className="swap-box">
          <h3>Swap this call</h3>
          <label className="small">Swap with
            <select value={swapTo} onChange={(e) => setSwapTo(e.target.value)}>
              <option value="">Choose…</option>
              {data.people.filter((p) => p.id !== me.id).map((p) => (
                <option key={p.id} value={p.id}>{p.initials}{daysOff(data, p.id, swapDays).length > 0 && ' (off)'}</option>
              ))}
            </select>
          </label>
          {myPackageDays.length > 1 && (
            <fieldset className="radios">
              <legend className="small">Days</legend>
              <label><input type="radio" checked={swapScope === 'day'} onChange={() => setSwapScope('day')} /> Just {long(day)}</label>
              <label><input type="radio" checked={swapScope === 'all'} onChange={() => setSwapScope('all')} /> All my days in this package ({dayList(myPackageDays)})</label>
            </fieldset>
          )}
          {swapOff && <p className="heads-up">{initials(swapTo)} is {swapOff}. You can still ask. If they confirm, they're on call and no longer off then.</p>}
          {!canRequest && noteField}
          <button className="btn" disabled={busy || !swapTo} onClick={swap}>Offer swap</button>
        </div>
      )}

      {msg && (
        <div className="result">
          <p className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>
          {msg.ok && <button ref={doneRef} className="btn" onClick={onClose}>Done</button>}
        </div>
      )}
    </div>
  )
}
