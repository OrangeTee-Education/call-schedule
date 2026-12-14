import { useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, blackoutPreview } from '../dates.js'
import { typeLabel, STATUS_TEXT } from './Chip.jsx'

function VacationForm({ reload }) {
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const blocked = blackoutPreview(start, end)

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
      <div className="btn-row"><button className="btn primary" disabled={busy || !start}>Send request</button></div>
      {msg && <p className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>}
    </form>
  )
}

export default function MyRequests({ data, reload }) {
  const [err, setErr] = useState('')
  if (!data.me) return <p className="muted">Your sign-in isn't linked to a call taker yet.</p>
  const ini = (id) => data.peopleById[id]?.initials
  const mine = data.requests.filter((r) => r.person_id === data.me.id)
  const incoming = data.swaps.filter((s) => s.to_person === data.me.id && s.status === 'proposed')
  const outgoing = data.swaps.filter((s) => s.from_person === data.me.id && s.status === 'proposed')

  const run = async (fn) => {
    setErr('')
    try { await fn(); await reload() } catch (e) { setErr(e.message) }
  }

  return (
    <div className="stack narrow">
      <h1 className="month-title">My requests</h1>
      {err && <p className="error" role="alert">{err}</p>}

      {(incoming.length > 0 || outgoing.length > 0) && (
        <div className="card">
          <h2>Swaps</h2>
          <ul className="plain">
            {incoming.map((s) => (
              <li key={s.id}>
                {ini(s.from_person)} asks you to take {dayList(s.give_days)}
                {s.take_days.length > 0 && <> and give back {dayList(s.take_days)}</>}
                {s.note && <span className="muted"> · “{s.note}”</span>}
                <div className="btn-row">
                  <button className="btn primary" onClick={() => run(() => rpc('respond_swap', { p_id: s.id, p_accept: true }))}>Confirm swap</button>
                  <button className="btn" onClick={() => run(() => rpc('respond_swap', { p_id: s.id, p_accept: false }))}>Decline</button>
                </div>
              </li>
            ))}
            {outgoing.map((s) => (
              <li key={s.id}>
                Waiting for {ini(s.to_person)} to confirm taking {dayList(s.give_days)}
                <button className="link-btn" onClick={() => run(() => rpc('cancel_swap', { p_id: s.id }))}>Cancel</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <VacationForm reload={reload} />

      <div className="card">
        <h2>Call, no-call and vacation requests</h2>
        {mine.length === 0 ? <p className="muted small">No requests yet. Click a day on the calendar to request call or no call.</p> : (
          <ul className="plain">
            {mine.map((r) => (
              <li key={r.id} className="req-line">
                <span><b>{typeLabel(r.type)}</b> · {dayList(r.days)}</span>
                <span className={'status ' + r.status}>{STATUS_TEXT[r.status]}</span>
                {r.decision_note && <span className="muted small">“{r.decision_note}”</span>}
                {['pending', 'approved'].includes(r.status) && (
                  <button className="link-btn" onClick={() => run(() => rpc('withdraw_request', { p_id: r.id }))}>
                    {r.status === 'pending' ? 'Withdraw' : 'Ask to withdraw'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
