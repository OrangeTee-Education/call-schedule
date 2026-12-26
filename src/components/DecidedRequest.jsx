import { useLayoutEffect, useState } from 'react'
import { rpc } from '../supabase.js'
import { blockedWeekendDays, dayList } from '../dates.js'
import { takenMonday, takingBack } from '../timeOff.js'
import { RuleNotes, useApprovalNotes, whyFinal } from './Approvals.jsx'
import { typeLabel, STATUS_TEXT } from './Chip.jsx'

// Someone else's request that was already approved or denied, in the day pop-up for whoever can overrule it (an approved vacation is in
// VacationDays.jsx instead: its days are taken back, #54). They can overrule it
// there, with the calendar in view: before they confirm, it says what changes and what stays, and `preview(days)`
// outlines the days that would change. public.overrule_request in the database enforces the rules.
// `startAsking` opens it straight at the question, when it was opened from its tag on the calendar (#44).
export default function DecidedRequest({ request: r, data, run, busy, preview, startAsking = false }) {
  const [asking, setAsking] = useState(startAsking)
  const [note, setNote] = useState('')
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const who = ini(r.person_id)
  const approved = r.status === 'approved'

  const back = takingBack(data, r)
  const found = useApprovalNotes(r, data, asking && !approved)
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
  useLayoutEffect(() => {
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
          {!approved && found.blocks.length > 0 ? (
            <><p>This can't be approved now:</p><RuleNotes found={found} /></>
          ) : (
            <>
              <p>{approved
                ? r.type === 'call' ? <>Opens up <b>{dayList(changes)}</b>. Nobody will be on call then.</> : <>{who} can be put on call again <b>{dayList(changes)}</b>.</>
                : r.type === 'call' ? (changes.length > 0 ? <>Puts {who} on call <b>{dayList(changes)}</b>.</> : <>{who} is already on call on these days, so the schedule stays the same.</>)
                  : r.type === 'no_call' ? <>Keeps {who} off call <b>{dayList(changes)}</b>.</>
                    : <>Puts {who} on vacation <b>{dayList(changes)}</b>{weekends.length > 0 && <>, and off call {dayList(weekends)}</>}.</>}</p>
              {approved && stays.map(([days, why]) => <p key={why + days} className="small">{dayList(days)} won't change: {why}.</p>)}
              {!approved && <RuleNotes found={found} />}
              {r.type === 'call' && inYear > 0 && total !== undefined && <p className="small">{who} goes from {total} to {total + (approved ? -inYear : inYear)} call days in {year}.</p>}
              <label className="small">Note to {who} (optional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>
            </>
          )}
          <div className="btn-row">
            {(approved || (found.loaded && found.blocks.length === 0)) && <button className={'btn ' + (approved ? 'danger' : 'primary')} disabled={busy} onClick={overrule}>{approved ? 'Take back approval' : 'Approve'}</button>}
            <button className="btn" autoFocus onClick={() => setAsking(false)}>Leave as is</button>
          </div>
        </div>
      )}
    </li>
  )
}
