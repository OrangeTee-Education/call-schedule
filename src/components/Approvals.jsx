import { useState } from 'react'
import { rpc } from '../supabase.js'
import { blockedWeekendDays, dayList, short, todayIso } from '../dates.js'
import { daysOnCall, isWaiting, takenMonday, takingBack } from '../timeOff.js'
import { typeLabel, STATUS_TEXT } from './Chip.jsx'

// Mirrors public.can_decide in the database (which is what actually enforces it).
export function canDecide(r, data) {
  const roles = data.myRoles
  if (!data.me || r.person_id === data.me.id) return false // nobody decides their own, admins included
  if (roles.has('admin') || roles.has(r.approver_role)) return true
  return ['call', 'no_call'].includes(r.type) && roles.has('vacation_scheduler')
}

// PD and admins can overrule a decision. Mirrors the checks at the top of public.overrule_request.
export const isOverruler = (data) => data.myRoles.has('vacation_scheduler') || data.myRoles.has('admin')
// Why an overruler can't overrule this one, or '' if they can.
export function whyFinal(r, data) {
  if (r.type === 'vacation' && r.status === 'approved') return `Only ${data.peopleById[r.person_id]?.initials} can give up an approved vacation.`
  if (!data.myRoles.has('vacation_scheduler') && r.decided_by && data.rolesOf(r.decided_by).has('vacation_scheduler')) return "PD's decisions are final."
  return ''
}

// What to know before approving a request: `blocks` would stop it (the database refuses), `notes` wouldn't.
export function conflicts(r, data) {
  const out = [] // blocks
  const notes = []
  const undecided = r.status === 'pending' || r.status === 'denied'
  const monday = r.type === 'call' && undecided ? takenMonday(data, r.person_id, r.days) : null
  if (monday) notes.push(`${data.peopleById[data.assignments[monday].person_id]?.initials} already has ${short(monday)} and keeps it; approving gives ${data.peopleById[r.person_id]?.initials} the other days`)
  for (const d of r.days) {
    if (d === monday) continue
    const a = data.assignments[d]
    if (r.type === 'call' && a && a.person_id !== r.person_id) out.push(`${short(d)} is held by ${data.peopleById[a.person_id]?.initials}`)
    if (r.type === 'call' && data.unavailable.some((u) => u.person_id === r.person_id && u.day === d)) out.push(`they're off ${short(d)}`)
  }
  if (r.type !== 'call' && undecided) {
    const onCall = (days) => daysOnCall(data, r.person_id, days)
    const during = onCall(r.days)
    const around = r.type === 'vacation' ? onCall(blockedWeekendDays(r.days)) : []
    if (during.length) out.push(`they're on call ${dayList(during)}`)
    if (around.length) out.push(`they're on call ${dayList(around)}, in a weekend this vacation would block`)
    if (out.length) out.push('they have to swap that call with someone before you can approve this')
  }
  if (r.status === 'denied') {
    const passed = r.days.filter((d) => d < todayIso())
    if (passed.length) out.push(`${dayList(passed)} already passed`)
    // They may have asked again since. The same rule as making a request.
    const again = data.activeRequests.filter((o) => o.id !== r.id && o.person_id === r.person_id
      && (r.type !== 'vacation' || (o.type === 'vacation' && r.days.every((d) => o.days.includes(d)))))
    const both = r.days.filter((d) => d !== monday && again.some((o) => o.days.includes(d)))
    if (both.length) out.push(`${data.peopleById[r.person_id]?.initials} has another request that includes ${dayList(both)}`)
  }
  const others = data.activeRequests.filter((o) => o.id !== r.id && o.person_id !== r.person_id && o.type === r.type && o.type === 'call' && o.days.some((d) => d !== monday && r.days.includes(d)))
  for (const o of others) notes.push(`${data.peopleById[o.person_id]?.initials} also asked for some of these days`)
  return { blocks: out, notes }
}

function RequestCard({ r, data, reload }) {
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const who = data.peopleById[r.person_id]?.initials
  const counts = data.counts.find((c) => c.person_id === r.person_id && c.scope === 'anticipated' && c.year === Number(r.days[0].slice(0, 4)))
  const { blocks, notes } = conflicts(r, data)
  const issues = [...notes, ...blocks]
  const withdrawal = r.status === 'withdrawal_pending'
  const { finished, had } = withdrawal ? takingBack(data, r) : { finished: [], had: [] }

  async function decide(approve) {
    setBusy(true)
    setMsg(null)
    try {
      await rpc('decide_request', { p_id: r.id, p_approve: approve, p_note: note || null })
      await reload()
    } catch (e) {
      setMsg(e.message)
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2>{who} · {withdrawal ? `withdraw ${typeLabel(r.type)}` : typeLabel(r.type)}</h2>
        <span className="muted small">{STATUS_TEXT[r.status]} · sent {new Date(r.created_at).toLocaleDateString()}</span>
      </div>
      <p><b>{dayList(r.days)}</b></p>
      {r.note && <p className="muted">“{r.note}”</p>}
      {withdrawal && <p className="small">{who} wants to give these days back. Approving releases them{finished.length > 0 && `, except ${dayList(finished)}: that's already on the finished schedule, so ${who} keeps it`}.{had.length > 0 && ` ${who} also keeps ${dayList(had)}, which ${who} had before this request.`}</p>}
      {issues.length > 0 && <ul className="warn">{issues.map((t, i) => <li key={i}>{t}</li>)}</ul>}
      {counts && <p className="muted small">{who} so far: {counts.total} days, {Number(counts.weekend_blocks).toFixed(2).replace(/\.00$/, '')} weekend blocks, {counts.holidays} holidays.</p>}
      <label className="small">Note to {who} (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="btn-row">
        <button className="btn primary" disabled={busy} onClick={() => decide(true)}>{withdrawal ? 'Release days' : 'Approve'}</button>
        <button className="btn" disabled={busy} onClick={() => decide(false)}>{withdrawal ? 'Keep as is' : 'Deny'}</button>
      </div>
      {msg && <p className="error" role="alert">{msg}</p>}
    </div>
  )
}

function AccountCard({ a, data, reload }) {
  const [initials, setInitials] = useState(a.initials ?? '')
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const existing = data.people.find((p) => p.initials === initials.trim().toUpperCase())
  const taken = existing?.auth_user_id
  const days = existing ? Object.values(data.assignments).filter((x) => x.person_id === existing.id).length : 0

  async function decide(approve) {
    setBusy(true)
    setMsg(null)
    try {
      await rpc('decide_account', { p_id: a.id, p_approve: approve, p_initials: initials || null, p_note: note || null })
      await reload()
    } catch (e) {
      setMsg(e.message)
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <div className="card-head">
        <h2>New account · {a.full_name || a.email}</h2>
        <span className="muted small">sent {new Date(a.created_at).toLocaleDateString()}</span>
      </div>
      <p className="small">{a.email}</p>
      <label className="small">Initials
        <input value={initials} maxLength={3} onChange={(e) => setInitials(e.target.value.toUpperCase())} style={{ maxWidth: 120 }} />
      </label>
      <p className="small">
        {!initials ? 'Enter their initials.'
          : taken ? <span className="error">{existing.initials} already has an account. Approving will fail; check the initials.</span>
          : existing ? <>Links to the existing <b>{existing.initials}</b> on the schedule ({days} days so far).</>
          : <>Adds <b>{initials}</b> as a new call taker.</>}
      </p>
      <label className="small">Note (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="btn-row">
        <button className="btn primary" disabled={busy || !initials} onClick={() => decide(true)}>Approve</button>
        <button className="btn" disabled={busy} onClick={() => decide(false)}>Deny</button>
      </div>
      {msg && <p className="error" role="alert">{msg}</p>}
    </div>
  )
}

export default function Approvals({ data, reload }) {
  const waiting = data.requests
    .filter((r) => isWaiting(r) && canDecide(r, data))
    .sort((a, b) => a.days[0].localeCompare(b.days[0]))
  const recentSwaps = data.swaps.filter((s) => s.status === 'confirmed').slice(0, 10)
  const ini = (id) => data.peopleById[id]?.initials
  return (
    <div className="stack narrow">
      <h1 className="month-title">Approvals</h1>
      {waiting.length === 0 && data.accountRequests.length === 0 && <p className="muted">Nothing is waiting for you.</p>}
      {data.accountRequests.map((a) => <AccountCard key={a.id} a={a} data={data} reload={reload} />)}
      {waiting.map((r) => <RequestCard key={r.id} r={r} data={data} reload={reload} />)}
      <div className="card">
        <h2>Recent swaps</h2>
        {recentSwaps.length === 0 ? <p className="muted small">No swaps yet.</p> : (
          <ul className="plain">
            {recentSwaps.map((s) => (
              <li key={s.id}>{ini(s.to_person)} took {dayList(s.give_days)} from {ini(s.from_person)}
                {s.take_days.length > 0 && <>; {ini(s.from_person)} took {dayList(s.take_days)} back</>}
                <span className="muted small"> · {new Date(s.responded_at).toLocaleDateString()}</span></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
