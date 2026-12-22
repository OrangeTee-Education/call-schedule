import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { addDays, dayList } from '../dates.js'
import { vacationAsk, whyNot } from '../vacation.js'

// Below this width the counts drop under the calendar, so the card sits at the bottom of the screen. Matches styles.css.
export const BOTTOM = '(max-width: 1210px)'

// Asking for vacation (#40). Each day off is clicked once on the calendar, and clicking it again takes it out. This card
// says which days those are, what comes with them, and sends them as one request. It sits beside the calendar, so the
// calendar never moves between clicks. `refused` is why the last day clicked couldn't be picked.
export default function VacationCard({ data, days, firstNote, refused, reload, onSent, onCancel }) {
  const [note, setNote] = useState(firstNote ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')
  const [asked, setAsked] = useState(null) // what's being sent, so the card doesn't change while the calendar catches up
  const card = useRef(null)
  const done = useRef(null)
  const v = asked ?? vacationAsk(data, data.me.id, days)
  useEffect(() => { if (sent) done.current?.focus({ preventScroll: true }) }, [sent])
  useEffect(() => setError(''), [days])

  // At the bottom of the screen, leave room to scroll the last week above it.
  useLayoutEffect(() => {
    const room = () => { document.body.style.paddingBottom = window.matchMedia(BOTTOM).matches ? `${card.current.offsetHeight}px` : '' }
    const sizes = new ResizeObserver(room) // also runs once as soon as it starts watching
    sizes.observe(card.current)
    window.addEventListener('resize', room)
    return () => { sizes.disconnect(); window.removeEventListener('resize', room); document.body.style.paddingBottom = '' }
  }, [])

  async function send() {
    setBusy(true); setError(''); setAsked(v)
    try {
      await rpc('submit_request', { p_type: 'vacation', p_days: v.ask, p_note: note || null })
      await reload()
      setSent(dayList(v.ask)); onSent()
    } catch (e) {
      await reload() // someone may have changed the schedule in the meantime
      setAsked(null); setError(e.message)
    }
    setBusy(false)
  }

  const stopped = whyNot(v) // something changed since a day was picked
  const calls = [...new Set(v.postCall.map((d) => addDays(d, -1)))]
  return (
    <section className="card vac-card" aria-label="Request vacation" ref={card}>
      <div className="card-head">
        <h2>Request vacation</h2>
        {!sent && <button className="close-btn" onClick={onCancel}><span aria-hidden="true">✕</span> Cancel</button>}
      </div>
      {sent ? (
        <>
          <p className="ok" role="status">Vacation request sent for {sent}.</p>
          <div className="btn-row"><button ref={done} className="btn" onClick={onCancel}>Done</button></div>
        </>
      ) : (
        <>
          <div role="status" className="vac-days">
            {v.ask.length > 0 && <p><b>{dayList(v.ask)}</b></p>}
            {v.nothing && <p className="small">You're on call {dayList(calls)}, so you're post-call and already off {dayList(v.postCall)}. There's nothing to send for that day alone.</p>}
            {v.canSend && v.blocked.length > 0 && <p className="small">Also keeps you off call {dayList(v.blocked)}.</p>}
            {v.canSend && v.keeps.length > 0 && <p className="small">You're on call {dayList(v.keeps)}, next to this vacation. You keep that call, and the scheduler sees a note.</p>}
            {v.canSend && v.postCall.length > 0 && <p className="small">You're post-call {dayList(v.postCall)}, so you're already off then.</p>}
            {v.canSend && v.releasing.length > 0 && <p className="small">You asked to withdraw your call on {dayList(v.releasing)}. A scheduler has to release it before this can be approved.</p>}
          </div>
          <p className="muted small">{v.ask.length ? 'Click any other day you want off, or click a day again to take it out.' : 'Click each day you want off.'}</p>
          {(refused || stopped) && <p className="heads-up" role="alert">{refused || stopped}</p>}
          {v.canSend && (
            <div className="vac-send">
              <label className="small">Note (optional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
              <button className="btn primary" disabled={busy} onClick={send}>Send {v.ask.length === 1 ? '1 day' : `${v.ask.length} days`}</button>
            </div>
          )}
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
    </section>
  )
}
