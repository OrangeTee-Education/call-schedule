import { useEffect, useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList } from '../dates.js'
import { isWaiting, takingBack } from '../timeOff.js'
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

function RequestCard({ r, data, reload }) {
  const [note, setNote] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const who = data.peopleById[r.person_id]?.initials
  const counts = data.counts.find((c) => c.person_id === r.person_id && c.scope === 'anticipated' && c.year === Number(r.days[0].slice(0, 4)))
  const withdrawal = r.status === 'withdrawal_pending'
  const found = useApprovalNotes(r, data, !withdrawal)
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
      {!withdrawal && <RuleNotes found={found} />}
      {counts && <p className="muted small">{who} so far: {counts.total} days, {Number(counts.weekend_blocks).toFixed(2).replace(/\.00$/, '')} weekend blocks, {counts.holidays} holidays.</p>}
      <label className="small">Note to {who} (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="btn-row">
        <button className="btn primary" disabled={busy || (!withdrawal && (!found.loaded || found.blocks.length > 0))} onClick={() => decide(true)}>{withdrawal ? 'Release days' : 'Approve'}</button>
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
