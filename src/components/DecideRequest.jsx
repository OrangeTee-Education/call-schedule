import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { dayCredit, dayList, monthName, sentAt } from '../dates.js'
import { firstAsked, isWaiting, liveDays, takenMonday, takingBack } from '../timeOff.js'
import { weekendsOpened } from '../vacation.js'
import { RuleNotes, useApprovalNotes } from './Approvals.jsx'
import { typeLabel } from './Chip.jsx'

const fmt = (n) => Number(n).toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth']
const COLUMNS = [['weekdays', 'weekdays'], ['weekend_blocks', 'weekends'], ['holidays', 'holidays'], ['total', 'total']]

// A waiting request, opened from its tag on the calendar (#44): what it is, when it was sent and who else asked, the
// rule notes, the person's counts before and after, and the buttons. A request to withdraw is decided the same way:
// Release days or Keep as is. Its days stay outlined on the calendar while this is open (`preview`).
// `shown` is the days on the calendar page, so days in another month can be named in words.
// public.decide_request in the database enforces every rule.
export default function DecideRequest({ request: r, data, run, busy, preview, shown }) {
  const [note, setNote] = useState('')
  const ref = useRef(null)
  // Keyboard users land on the request, so the next Tab reaches its note and buttons.
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const who = ini(r.person_id)
  const withdrawal = r.status === 'withdrawal_pending'
  const kind = typeLabel(r.type)
  const found = useApprovalNotes(r, data, !withdrawal)
  const back = withdrawal ? takingBack(data, r) : null

  useLayoutEffect(() => {
    preview(r.days)
    return () => preview([])
  }, [r.days, preview])

  // Other requests still waiting for any of the same days, and which came in first.
  const others = data.requests.filter((o) => o.id !== r.id && isWaiting(o) && o.person_id !== r.person_id
    && liveDays(data, o).some((d) => r.days.includes(d))).sort(firstAsked)
  const order = [r, ...others].sort(firstAsked)
  const place = order.indexOf(r)
  // Always both people's initials (#72), so nobody has to work out which one "this one" is.
  const cameFirst = (o) => {
    const [first, second] = [r, o].sort(firstAsked)
    return `${ini(first.person_id)}'s request came before ${ini(second.person_id)}'s.`
  }

  // Days that aren't on this page of the calendar, by month.
  const elsewhere = {}
  for (const d of r.days.filter((x) => !shown.includes(x))) (elsewhere[d.slice(0, 7)] ??= []).push(d)

  const weekends = withdrawal && r.type === 'vacation' ? weekendsOpened(data, r.person_id, back.opens) : []

  // Counts for the year of the first day: before, and after for call (the only kind that changes them).
  const year = Number(r.days[0].slice(0, 4))
  const before = data.counts.find((c) => c.person_id === r.person_id && c.scope === 'anticipated' && c.year === year)
  const monday = r.type === 'call' && !withdrawal ? takenMonday(data, r.person_id, r.days) : null
  const changing = r.type !== 'call' ? []
    : withdrawal ? back.opens
      : r.days.filter((d) => d !== monday && data.assignments[d]?.person_id !== r.person_id)
  const inYear = changing.filter((d) => d.startsWith(String(year)))
  const after = before && Object.fromEntries(COLUMNS.map(([k]) => [k,
    inYear.reduce((t, d) => t + (withdrawal ? -1 : 1) * dayCredit(d, data.holidays)[k], Number(before[k]))]))

  const decide = (approve) => {
    const done = withdrawal
      ? approve
        ? `Released. ${r.type === 'call' ? `${dayList(back.opens) || 'No days'} ${back.opens.length === 1 ? 'is' : 'are'} open again.` : `${who} isn't off ${dayList([...back.opens, ...weekends])} any more.`}`
        : `Kept as is. ${who} still has ${dayList(r.days)}.`
      : approve
        ? r.type === 'call' ? `Approved. ${who} is on call ${dayList(changing.length ? changing : r.days)}.`
          : r.type === 'no_call' ? `Approved. ${who} is off call ${dayList(r.days)}.`
            : `Approved. ${who} is on vacation ${dayList(r.days)}.`
        : `Denied. ${who}'s ${kind} request is off the calendar.`
    run(() => rpc('decide_request', { p_id: r.id, p_approve: approve, p_note: note || null }), done, true)
  }

  return (
    <section className="decide" ref={ref} tabIndex={-1} aria-label={`${who} ${withdrawal ? 'withdraw ' : ''}${kind} request`}>
      <h3>{who} · {withdrawal ? `withdraw ${kind}` : kind}</h3>
      <p><b>{dayList(r.days)}</b></p>
      {Object.entries(elsewhere).map(([m, days]) => (
        <p key={m} className="small muted">Also {dayList(days)} in {monthName(Number(m.slice(0, 4)), Number(m.slice(5)) - 1).split(' ')[0]}, not on this page.</p>
      ))}
      <p className="small">Sent {sentAt(r.created_at)}{others.length > 0 && <> · <b>came in {ORDINAL[place] ?? `number ${place + 1}`}</b></>}</p>
      {others.length > 0 && (
        <ul className="plain small">
          {others.map((o) => (
            <li key={o.id}>{ini(o.person_id)} also asked for {typeLabel(o.type)} {dayList(o.days.filter((d) => r.days.includes(d)))}, sent {sentAt(o.created_at)}. <b>{cameFirst(o)}</b></li>
          ))}
        </ul>
      )}
      {r.note && <p className="muted">“{r.note}”</p>}

      {withdrawal
        ? <p className="small">{who} wants to give these days back. Releasing them {back.opens.length > 0 ? `opens ${dayList(back.opens)}` : 'opens nothing'}
            {weekends.length > 0 && `, and the weekend it blocks: ${dayList(weekends)}`}
            {back.finished.length > 0 && `. ${who} keeps ${dayList(back.finished)}, which is on the finished schedule`}
            {back.had.length > 0 && `. ${who} also keeps ${dayList(back.had)}, which ${who} had before this request`}
            {back.swapped.length > 0 && `. ${dayList(back.swapped)} stays with whoever took it in a swap`}.</p>
        : <RuleNotes found={found} />}

      {before && (
        <div className="small">
          <p>{who}'s {year} counts{inYear.length > 0 ? (withdrawal ? ', if released:' : ', if approved:') : ':'}</p>
          <ul className="counts-change">
            {COLUMNS.map(([k, label]) => (
              <li key={k}><span className="muted">{label}</span> <b>{fmt(before[k])}{after[k] !== Number(before[k]) && <> → {fmt(after[k])}</>}</b></li>
            ))}
          </ul>
        </div>
      )}

      <label className="small">Note to {who} (optional)
        <input value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="btn-row">
        <button className="btn primary" disabled={busy || (!withdrawal && (!found.loaded || found.blocks.length > 0))} onClick={() => decide(true)}>
          {withdrawal ? 'Release days' : 'Approve'}</button>
        <button className="btn" disabled={busy} onClick={() => decide(false)}>{withdrawal ? 'Keep as is' : 'Deny'}</button>
      </div>
    </section>
  )
}
