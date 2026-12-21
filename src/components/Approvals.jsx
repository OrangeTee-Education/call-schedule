import { useEffect, useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, sentAt } from '../dates.js'
import { isWaiting } from '../timeOff.js'
import { typeLabel } from './Chip.jsx'

// Mirrors public.can_decide in the database (which is what actually enforces it): PC, PD and MW can each decide any
// request except their own (#44).
export const isScheduler = (data) => ['call_scheduler', 'vacation_scheduler', 'admin'].some((r) => data.myRoles.has(r))
export function canDecide(r, data) {
  if (!data.me || r.person_id === data.me.id) return false // nobody decides their own, admins included
  return isScheduler(data)
}

// PD and admins can overrule a decision. Mirrors the checks at the top of public.overrule_request.
export const isOverruler = (data) => data.myRoles.has('vacation_scheduler') || data.myRoles.has('admin')
// Why an overruler can't overrule this one, or '' if they can.
export function whyFinal(r, data) {
  if (r.type === 'vacation' && r.status === 'approved') return `Only ${data.peopleById[r.person_id]?.initials} can give up an approved vacation.`
  if (!data.myRoles.has('vacation_scheduler') && r.decided_by && data.rolesOf(r.decided_by).has('vacation_scheduler')) return "PD's decisions are final."
  return ''
}

// What clicking a request's tag on the calendar opens it for: 'decide' a waiting one, 'overrule' a decided one (PD and
// MW), or null when it just opens the day.
export function opensFor(r, data) {
  if (!r) return null
  if (isWaiting(r)) return canDecide(r, data) ? 'decide' : null
  if (['approved', 'denied'].includes(r.status) && isOverruler(data) && r.person_id !== data.me.id) return 'overrule'
  return null
}

// The waiting requests you can decide, in the order to work through them: by their first day, then who asked first.
export const toDecide = (data) => data.requests.filter((r) => isWaiting(r) && canDecide(r, data))
  .sort((a, b) => a.days[0].localeCompare(b.days[0]) || a.created_at.localeCompare(b.created_at))

// What to know before approving a request (#48), from public.approval_notes in the database: the same list the
// approval itself checks, so the card and the button never disagree. Each note is { rule, level, note }:
// block = approving is refused · note = it goes against a rule, the scheduler decides · info = what approving does.
// `when` is false to skip asking. Asks again whenever anything on the schedule changes.
export function useApprovalNotes(r, data, when = true) {
  const [notes, setNotes] = useState(null)
  useEffect(() => {
    if (!when) return
    let current = true
    rpc('approval_notes', { p_id: r.id }).then((n) => current && setNotes(n), () => current && setNotes([]))
    return () => { current = false }
  }, [r.id, r.status, data, when])
  const of = (level) => (notes ?? []).filter((n) => n.level === level)
  return { loaded: notes !== null, blocks: of('block'), notes: of('note'), info: of('info') }
}

// The notes, each with the rule it comes from. "Fits the rules" when nothing is wrong.
export function RuleNotes({ found }) {
  if (!found.loaded) return <p className="muted small">Checking the rules…</p>
  const line = (n) => <li key={n.rule + n.note}><b>{n.rule}:</b> {n.note}.</li>
  return (
    <>
      {found.blocks.length > 0 && <><p className="error small">Can't be approved until this changes:</p><ul className="warn">{found.blocks.map(line)}</ul></>}
      {found.notes.length > 0 && <><p className="small">Approving goes against these rules. It's your call:</p><ul className="warn">{found.notes.map(line)}</ul></>}
      {found.blocks.length + found.notes.length === 0 && <p className="ok small">Fits the rules.</p>}
      {found.info.length > 0 && <ul className="plain muted small">{found.info.map(line)}</ul>}
    </>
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

// New accounts, and a list of the requests waiting for you. Requests are decided on the calendar, so each one has a
// button that opens it there (#44).
export default function Approvals({ data, reload, openRequest }) {
  const waiting = toDecide(data)
  const recentSwaps = data.swaps.filter((s) => s.status === 'confirmed').slice(0, 10)
  const ini = (id) => data.peopleById[id]?.initials
  return (
    <div className="stack narrow">
      <h1 className="month-title">Approvals</h1>
      {waiting.length === 0 && data.accountRequests.length === 0 && <p className="muted">Nothing is waiting for you.</p>}
      {data.accountRequests.map((a) => <AccountCard key={a.id} a={a} data={data} reload={reload} />)}
      {waiting.length > 0 && (
        <div className="card">
          <h2>{waiting.length} {waiting.length === 1 ? 'request' : 'requests'} to decide</h2>
          <p className="muted small">Each one opens on the calendar, so you see what it changes before you decide.</p>
          <ul className="plain">
            {waiting.map((r) => (
              <li key={r.id} className="req-line">
                <span><b>{ini(r.person_id)} {r.status === 'withdrawal_pending' ? `withdraw ${typeLabel(r.type)}` : typeLabel(r.type)}</b> · {dayList(r.days)}</span>
                <span className="muted small">Sent {sentAt(r.created_at)}</span>
                <button className="btn" onClick={() => openRequest(r.id)}
                  aria-label={`Show ${ini(r.person_id)} ${typeLabel(r.type)} ${dayList(r.days)} on the calendar`}>Show on calendar</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="card">
        <h2>Recent swaps</h2>
        {recentSwaps.length === 0 ? <p className="muted small">No swaps yet.</p> : (
          <ul className="plain">
            {recentSwaps.map((s) => (
              <li key={s.id}>{[
                  s.give_days.length > 0 && `${ini(s.to_person)} took ${dayList(s.give_days)} from ${ini(s.from_person)}`,
                  s.take_days.length > 0 && `${ini(s.from_person)} took ${dayList(s.take_days)} ${s.give_days.length > 0 ? 'back' : `from ${ini(s.to_person)}`}`,
                ].filter(Boolean).join('; ')}
                <span className="muted small"> · {new Date(s.responded_at).toLocaleDateString()}</span></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
