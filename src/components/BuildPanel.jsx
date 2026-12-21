import { useEffect, useRef, useState } from 'react'
import { dayList, long, monthName, packageFriday, short } from '../dates.js'
import { choicesFor, countChanges, fillFor, holderOf, kindOf, originOf, whyNot, whyNotBack } from '../build.js'
import { daysGivenUp } from '../timeOff.js'
import { opensFor } from './Approvals.jsx'
import { RequestChip, typeLabel } from './Chip.jsx'

const fmt = (n) => Number(n).toFixed(2).replace(/\.00$/, '')

// The day pop-up while a month is being built (#32): who's on the day, and everyone who could be, with the people who
// can't greyed out and why. Picking someone fills the day, or its whole weekend package, in the draft.
// `inMonth` says whether the day is built with this month; `onPlace(days, personId, kept)` changes the draft.
export default function BuildPanel({ data, draft, day, inMonth, buildingYm, year, onPlace, onPick, onClose, preview }) {
  const { whole } = choicesFor(data, draft, day)
  const [scope, setScope] = useState(whole ? 'package' : 'day')
  const first = useRef(null)
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const kind = kindOf(data, day)
  const live = data.assignments[day]
  const holder = holderOf(data, draft, day)
  const { fill, kept } = fillFor(data, draft, day, scope)
  const changes = countChanges(data, draft, year)
  const cantGoBack = whyNotBack(data, draft, day)
  const hol = data.holidays[day]
  const requests = data.activeRequests.filter((r) => r.days.includes(day) && !daysGivenUp(data, r).includes(day)
    && !(r.type === 'vacation' && r.status === 'approved'))

  // The days a pick would fill stay outlined on the calendar while the pop-up is open.
  useEffect(() => {
    preview(inMonth && kind !== 'fixed' ? fill : [])
    return () => preview([])
  }, [fill.join(), inMonth, kind, preview]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { first.current?.focus({ preventScroll: true }) }, [])

  const counts = (p) => {
    const c = data.counts.find((x) => x.person_id === p.id && x.year === year && x.scope === 'anticipated')
    const v = (k) => (c ? Number(c[k]) : 0) + (changes[p.id]?.[k] ?? 0)
    return `${v('weekdays')} wkdy · ${fmt(v('weekend_blocks'))} wknd · ${v('total')} total`
  }
  const askedForCall = (p) => data.activeRequests.some((r) => r.person_id === p.id && r.type === 'call' && r.days.includes(day))

  const where = (() => {
    if (!holder) return <i className="muted">Open</i>
    const fromDraft = draft[day] !== undefined
    return (
      <>
        <b>{ini(holder)}</b>{' '}
        <span className="muted small">
          ({fromDraft ? (live ? `your draft; ${ini(live.person_id)} has it now, ${originOf(data, day)}` : 'your draft') : originOf(data, day)})
        </span>
      </>
    )
  })()

  const friday = packageFriday(day, data.holidays)
  const otherMonth = !inMonth && (() => {
    const ym = (friday ?? day).slice(0, 7)
    return monthName(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1).split(' ')[0]
  })()

  return (
    <div className="day-panel">
      <div className="card-head">
        <h2>{long(day)}</h2>
        <button className="close-btn" onClick={onClose}><span aria-hidden="true">✕</span> Close</button>
      </div>
      {hol && <p className="hol-line">{hol.name}</p>}
      <div className="facts">
        <div><span className="muted">On call:</span> {where}</div>
        {requests.length > 0 && (
          <div className="row-wrap"><span className="muted">Requests:</span>
            {requests.map((r) => (opensFor(r, data)
              ? <button key={r.id} className="chip-btn" onClick={() => onPick(r.id)} aria-label={`Open ${ini(r.person_id)} ${typeLabel(r.type)} request`}>
                  <RequestChip request={r} initials={ini(r.person_id)} /></button>
              : <RequestChip key={r.id} request={r} initials={ini(r.person_id)} />))}
          </div>
        )}
      </div>

      {!inMonth ? (
        <p className="small">This day is built with {otherMonth}'s schedule{friday ? `, as part of the weekend of ${short(friday)}` : ''}. To change it, build {otherMonth}.</p>
      ) : kind === 'fixed' ? (
        <p className="small">{live.swap_id ? `${ini(live.person_id)} has this day from a swap, so it stays with them.` : "This day has passed, so the person on it can't change. What's past is past."}</p>
      ) : (
        <>
          {kind === 'promised' && draft[day] === undefined && (
            <p className="heads-up">This is {ini(live.person_id)}'s {originOf(data, day)}. You can give it to someone else: when you save {monthName(Number(buildingYm.slice(0, 4)), Number(buildingYm.slice(5)) - 1).split(' ')[0]}, {ini(live.person_id)} gets an email saying so.</p>
          )}
          {whole && (
            <fieldset className="radios">
              <legend className="small">Put someone on</legend>
              <label><input type="radio" checked={scope === 'package'} onChange={() => setScope('package')} /> The whole package: {dayList(fillFor(data, draft, day, 'package').fill)}</label>
              <label><input type="radio" checked={scope === 'day'} onChange={() => setScope('day')} /> Just {long(day)}</label>
            </fieldset>
          )}
          {scope === 'package' && kept.length > 0 && (
            <ul className="plain small kept">
              {kept.map((k) => <li key={k.day}>{k.who ? `${ini(k.who)} keeps ${short(k.day)} (${k.why}).` : `${short(k.day)} ${k.why}.`}</li>)}
            </ul>
          )}
          <ul className="pick-list" aria-label={`Who to put on ${scope === 'package' ? dayList(fill) : long(day)}`}>
            {data.people.map((p, i) => {
              const off = whyNot(data, draft, p.id, fill)
              const already = fill.every((d) => holderOf(data, draft, d) === p.id)
              const disabled = Boolean(off) || already
              const id = `why-${p.id}`
              return (
                <li key={p.id}>
                  <button ref={i === data.people.findIndex((x) => !whyNot(data, draft, x.id, fill)) ? first : undefined}
                    className="pick" disabled={disabled} aria-describedby={id}
                    onClick={() => onPlace(fill, p.id, kept)}>
                    <b>{p.initials}</b>
                    <span id={id} className="small">
                      {off ? `Can't: ${off}` : already ? 'On it now' : counts(p)}
                      {!off && askedForCall(p) && <span className="tag">asked for call</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {draft[day] !== undefined && (
            <>
              <button className="link-btn strong" disabled={Boolean(cantGoBack)} onClick={() => onPlace([day], live?.person_id ?? null, [])}>
                {live ? `Put ${ini(live.person_id)} back on ${short(day)}` : `Leave ${short(day)} open`}
              </button>
              {cantGoBack && <p className="small">Can't put {ini(live.person_id)} back: {cantGoBack}</p>}
            </>
          )}
        </>
      )}
    </div>
  )
}
