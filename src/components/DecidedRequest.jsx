import { useEffect, useState } from 'react'
import { rpc } from '../supabase.js'
import { blockedWeekendDays, dayList } from '../dates.js'
import { takenMonday, takingBack } from '../timeOff.js'
import { conflicts, whyFinal } from './Approvals.jsx'
import { typeLabel, STATUS_TEXT } from './Chip.jsx'

// Someone else's request that was already approved or denied, in the day pop-up for PD and MW. They can overrule it
// there, with the calendar in view: before they confirm, it says what changes and what stays, and `preview(days)`
// outlines the days that would change. public.overrule_request in the database enforces the rules.
export default function DecidedRequest({ request: r, data, run, busy, preview }) {
  const [asking, setAsking] = useState(false)
  const [note, setNote] = useState('')
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const who = ini(r.person_id)
  const approved = r.status === 'approved'

  const back = takingBack(data, r)
  const { blocks, notes } = approved ? { blocks: [], notes: [] } : conflicts(r, data)
  const monday = r.type === 'call' ? takenMonday(data, r.person_id, r.days) : null
  const changes = approved ? back.opens : r.days.filter((d) => d !== monday && data.assignments[d]?.person_id !== r.person_id)
  const stays = [
    [back.finished, `on the finished schedule, so ${who} keeps it`],
    [back.had, `${who} had it before this request, so ${who} keeps it`],
    [back.passed, 'already passed'],
    ...back.swapped.map((d) => [[d], `swapped, so it stays with ${ini(data.assignments[d].person_id)}`]),
  ].filter(([days]) => days.length > 0)
  const final = whyFinal(r, data) || (approved && changes.length === 0 ? 'None of these days can be opened up any more.' : '')

  // Outline the days that would change for as long as the question is open.
  const key = asking ? changes.join() : ''
  useEffect(() => {
    preview(key ? key.split(',') : [])
    return () => preview([])
  }, [key, preview])

  const year = r.days[0].slice(0, 4)
  const total = data.counts.find((c) => c.person_id === r.person_id && c.scope === 'anticipated' && c.year === Number(year))?.total
  const inYear = changes.filter((d) => d.startsWith(year)).length
  const weekends = r.type === 'vacation' ? blockedWeekendDays(r.days) : []

  const overrule = () => {
    setAsking(false)
    run(() => rpc('overrule_request', { p_id: r.id, p_approve: !approved, p_note: note || null }),
      approved ? `Approval taken back. ${who}'s request is now denied.` : `Approved. ${who}'s request was denied before.`)
  }

  return (
    <li className="req-line">
      <span><b>{who} {typeLabel(r.type)}</b> · {dayList(r.days)}</span>
      <span className={`status ${r.status} ${r.type}`}>{STATUS_TEXT[r.status]} by {ini(r.decided_by)}</span>
      {r.decision_note && <span className="muted small">“{r.decision_note}”</span>}
      {final && <span className="muted small">{final}</span>}
      {!final && !asking && (
        <button className="link-btn" disabled={busy} onClick={() => setAsking(true)}>{approved ? 'Take back approval' : 'Approve after all'}</button>
      )}
      {!final && asking && (
        <div className="confirm overrule" role="group" aria-label={`Overrule the decision on ${who} ${typeLabel(r.type)}?`}>
          {blocks.length > 0 ? (
            <><p>This can't be approved now:</p><ul className="warn">{blocks.map((t) => <li key={t}>{t}</li>)}</ul></>
          ) : (
            <>
              <p>{approved
                ? r.type === 'call' ? <>Opens up <b>{dayList(changes)}</b>. Nobody will be on call then.</> : <>{who} can be put on call again <b>{dayList(changes)}</b>.</>
                : r.type === 'call' ? (changes.length > 0 ? <>Puts {who} on call <b>{dayList(changes)}</b>.</> : <>{who} is already on call on these days, so the schedule stays the same.</>)
                  : r.type === 'no_call' ? <>Keeps {who} off call <b>{dayList(changes)}</b>.</>
                    : <>Puts {who} on vacation <b>{dayList(changes)}</b>{weekends.length > 0 && <>, and off call {dayList(weekends)}</>}. After that, only {who} can give it up.</>}</p>
              {approved && stays.map(([days, why]) => <p key={why + days} className="small">{dayList(days)} won't change: {why}.</p>)}
              {notes.length > 0 && <ul className="warn">{notes.map((t) => <li key={t}>{t}</li>)}</ul>}
              {r.type === 'call' && inYear > 0 && total !== undefined && <p className="small">{who} goes from {total} to {total + (approved ? -inYear : inYear)} call days in {year}.</p>}
              <label className="small">Note to {who} (optional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
            </>
          )}
          <div className="btn-row">
            {blocks.length === 0 && <button className={'btn ' + (approved ? 'danger' : 'primary')} disabled={busy} onClick={overrule}>{approved ? 'Take back approval' : 'Approve'}</button>}
            <button className="btn" autoFocus onClick={() => setAsking(false)}>Leave as is</button>
          </div>
        </div>
      )}
    </li>
  )
}
