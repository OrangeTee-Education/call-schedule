import { useEffect, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { addDays, dayList, short } from '../dates.js'
import { vacationAsk } from '../vacation.js'

// The bar above the calendar while someone picks the last day of a vacation (#40). It stays in view while they scroll or
// change months. The days themselves are clicked on the calendar.
export function VacationBar({ first, onCancel }) {
  return (
    <div className="vac-bar" role="status">
      <p><b>Vacation from {short(first)}.</b> Now click your last day off.</p>
      <button className="btn" onClick={onCancel}>Cancel</button>
    </div>
  )
}

// The pop-up on the last day: the days, what comes with them, and anything in the way. The days stay outlined.
// `firstNote` is a note already typed on the day. `onRepick` goes back to picking the last day, `onSent()` says it's been
// sent, and `onCancel` leaves altogether.
export default function VacationAsk({ data, first, last, firstNote = '', reload, onRepick, onSent, onCancel }) {
  const [note, setNote] = useState(firstNote ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')
  const done = useRef(null)
  const card = useRef(null)
  const [asked, setAsked] = useState(null) // what was sent, so the pop-up doesn't change while the calendar catches up
  const v = asked ?? vacationAsk(data, data.me.id, first, last)
  // Just this day: the button that opened this is gone, so put the keyboard on the pop-up.
  useEffect(() => { card.current?.closest('.day-popup')?.focus({ preventScroll: true }) }, [])
  useEffect(() => { if (sent) done.current?.focus({ preventScroll: true }) }, [sent])

  async function send() {
    setBusy(true); setError(''); setAsked(v)
    try {
      await rpc('submit_request', { p_type: 'vacation', p_start: v.days[0], p_end: v.days.at(-1), p_note: note || null })
      await reload()
      setSent(dayList(v.ask)); onSent()
    } catch (e) {
      await reload() // someone may have changed the schedule in the meantime
      setAsked(null); setError(e.message)
    }
    setBusy(false)
  }

  if (sent) {
    return (
      <div className="day-panel">
        <h2>Vacation</h2>
        <p className="ok" role="status">Vacation request sent for {sent}.</p>
        <div className="btn-row"><button ref={done} className="btn" onClick={onCancel}>Done</button></div>
      </div>
    )
  }

  const calls = [...new Set(v.postCall.map((d) => addDays(d, -1)))]
  return (
    <div className="day-panel" ref={card}>
      <div className="card-head">
        <h2>Request vacation</h2>
        <button className="close-btn" onClick={onCancel}><span aria-hidden="true">✕</span> Cancel</button>
      </div>
      <p><b>{dayList(v.days)}</b></p>
      {v.ask.length === 0 && <p className="heads-up">You already have a vacation request for {v.days.length === 1 ? 'this day' : 'all of these days'}.</p>}
      {v.ask.length > 0 && v.have.length > 0 && <p className="small">You already have {dayList(v.have)}, so this asks for <b>{dayList(v.ask)}</b>.</p>}
      {v.nothing ? (
        <p className="heads-up">You're on call {dayList(calls)}, so you're post-call and already off {dayList(v.postCall)}. There's nothing to send.</p>
      ) : (
        <>
          {v.passed.length > 0 && <p className="heads-up">{dayList(v.passed)} already passed. Pick days from today on.</p>}
          {v.onCall.length > 0 && <p className="heads-up">You're on call {dayList(v.onCall)}. That call has to go first: click the day to swap it with someone, or to ask to withdraw it if it came from your own request. Then ask for the vacation.</p>}
          {v.clash.length > 0 && <p className="heads-up">You already have a request that includes {dayList(v.clash)}. Delete or withdraw that one first, then ask for the vacation.</p>}
          {v.canSend && v.blocked.length > 0 && <p className="small">Also keeps you off call {dayList(v.blocked)}.</p>}
          {v.canSend && v.keeps.length > 0 && <p className="small">You're on call {dayList(v.keeps)}, next to this vacation. You keep that call, and the scheduler sees a note.</p>}
          {v.canSend && v.postCall.length > 0 && <p className="small">You're post-call {dayList(v.postCall)}, so you're already off then.</p>}
          {v.canSend && v.releasing.length > 0 && <p className="small">You asked to withdraw your call on {dayList(v.releasing)}. A scheduler has to release it before this can be approved.</p>}
        </>
      )}
      {v.canSend && <label className="small">Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>}
      <div className="btn-row">
        {v.canSend && <button className="btn primary" disabled={busy} onClick={send}>Send request</button>}
        <button className="btn" disabled={busy} onClick={onRepick}>{v.days.length === 1 ? 'Several days' : 'Pick another last day'}</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  )
}
