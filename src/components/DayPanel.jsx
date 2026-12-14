import { useEffect, useState } from 'react'
import { rpc } from '../supabase.js'
import { long, dayList, todayIso, requestDeadline } from '../dates.js'
import { RequestChip } from './Chip.jsx'

const REASON = { vacation: 'vacation', no_call: 'no call', blackout: 'weekend blocked by vacation' }

export default function DayPanel({ data, day, reload, onClose }) {
  const [pkg, setPkg] = useState({ call: [day], no_call: [day] })
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [swapTo, setSwapTo] = useState('')
  const [swapScope, setSwapScope] = useState('day')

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
  const year = Number(day.slice(0, 4))
  const deadline = requestDeadline(day, data.settings[year]?.request_deadline_day ?? 15)
  const open = todayIso() <= deadline
  const me = data.me
  const mine = me && a?.person_id === me.id
  const myPackageDays = pkg.call.filter((d) => data.assignments[d]?.person_id === me?.id)

  async function act(fn, okText) {
    setBusy(true)
    setMsg(null)
    try {
      await fn()
      setMsg({ ok: true, text: okText })
      setNote('')
      await reload()
    } catch (e) {
      setMsg({ ok: false, text: e.message })
    }
    setBusy(false)
  }

  const request = (type) => act(() => rpc('submit_request', { p_type: type, p_start: day, p_note: note || null }),
    type === 'call' ? 'Call request sent to the scheduler.' : 'No-call request sent to the scheduler.')

  const swap = () => act(() => rpc('propose_swap', {
    p_to: swapTo,
    p_give: swapScope === 'day' ? [day] : myPackageDays,
    p_take: [],
    p_note: note || null,
  }), `Swap offered to ${initials(swapTo)}. It takes effect when they confirm.`)

  return (
    <div className="card selected">
      <div className="card-head">
        <div className="eyebrow">Selected day</div>
        <button className="link-btn" onClick={onClose}>Close</button>
      </div>
      <h2>{long(day)}</h2>
      {hol && <p className="hol-line">{hol.name}</p>}
      <div className="facts">
        <div><span className="muted">On call:</span> {a ? <b>{initials(a.person_id)}</b> : <i className="muted">Open</i>}
          {a && <span className="muted small"> ({a.source === 'confirmed' ? 'confirmed' : 'committed'})</span>}</div>
        {reqs.length > 0 && (
          <div className="row-wrap"><span className="muted">Requests:</span>
            {reqs.map((r) => <RequestChip key={r.id} request={r} initials={initials(r.person_id)} />)}</div>
        )}
        {off.length > 0 && (
          <div><span className="muted">Off:</span> {off.map((u) => `${initials(u.person_id)} (${REASON[u.reason]})`).join(', ')}</div>
        )}
        {pkg.call.length > 1 && <div className="muted small">A call request here covers {dayList(pkg.call)}.</div>}
      </div>

      {me && open && (
        <>
          <label className="small">Note (optional)
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. conference" />
          </label>
          <div className="btn-row">
            <button className="btn primary" disabled={busy} onClick={() => request('call')}>Request call</button>
            <button className="btn" disabled={busy} onClick={() => request('no_call')}>Request no call</button>
          </div>
          <p className="muted small">Requests for this month close {long(deadline)}.</p>
        </>
      )}
      {me && !open && !mine && <p className="muted small">Requests for this month are closed. Changes now happen through swaps.</p>}

      {mine && (
        <div className="swap-box">
          <h3>Swap this call</h3>
          <label className="small">Swap with
            <select value={swapTo} onChange={(e) => setSwapTo(e.target.value)}>
              <option value="">Choose…</option>
              {data.people.filter((p) => p.id !== me.id).map((p) => <option key={p.id} value={p.id}>{p.initials}</option>)}
            </select>
          </label>
          {myPackageDays.length > 1 && (
            <fieldset className="radios">
              <legend className="small">Days</legend>
              <label><input type="radio" checked={swapScope === 'day'} onChange={() => setSwapScope('day')} /> Just {long(day)}</label>
              <label><input type="radio" checked={swapScope === 'all'} onChange={() => setSwapScope('all')} /> All my days in this package ({dayList(myPackageDays)})</label>
            </fieldset>
          )}
          <button className="btn" disabled={busy || !swapTo} onClick={swap}>Offer swap</button>
        </div>
      )}

      {msg && <p className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>}
    </div>
  )
}
