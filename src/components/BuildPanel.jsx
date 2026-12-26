import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { dayList, long, monthName, packageFriday, short } from '../dates.js'
import { choicesFor, countChanges, fillFor, holderOf, kindOf, originOf, whyNot, whyNotBack } from '../build.js'
import { daysGivenUp } from '../timeOff.js'
import { opensFor } from './Approvals.jsx'
import { RequestChip, typeLabel } from './Chip.jsx'
import { PickVacationDays } from './VacationDays.jsx'
import { takenBackOn, vacationAround, vacationInTheWay } from '../takeBack.js'

const fmt = (n) => Number(n).toFixed(2).replace(/\.00$/, '')

// The day pop-up while a month is being built (#32): who's on the day, and everyone who could be, with the people who
// can't greyed out and why. Picking someone fills the day, or its whole weekend package, in the draft.
// `inMonth` says whether the day is built with this month; `onPlace(days, personId, kept)` changes the draft.
// `builtMonth` is each person's days in the month being built ({ name, counts }, #74), shown next to their name.
// Someone greyed out because of a vacation has a link to take those days back (#54). That happens at once, not on Save.
export default function BuildPanel({ reload, data, draft, day, inMonth, buildingYm, year, builtMonth, onPlace, onPick, onClose, preview }) {
  const { whole } = choicesFor(data, draft, day)
  const [scope, setScope] = useState(whole ? 'package' : 'day')
  const first = useRef(null)
  const [asking, setAsking] = useState(null) // taking back or putting back vacation: { personId, choices, start, back }
  const [msg, setMsg] = useState(null) // { ok, text }: what came of it
  const [busy, setBusy] = useState(false)
  const result = useRef(null)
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
  // While vacation days are being ticked, those are outlined instead.
  useLayoutEffect(() => {
    if (asking) return
    preview(inMonth && kind !== 'fixed' ? fill : [])
    return () => preview([])
  }, [fill.join(), inMonth, kind, preview, Boolean(asking)]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { first.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { // the button just used is gone, so keyboard users land back on the list, with what happened in view
    if (!msg) return
    first.current?.focus({ preventScroll: true })
    result.current?.scrollIntoView({ block: 'nearest' })
  }, [msg])

  async function act(fn, okText) {
    setBusy(true); setMsg(null)
    try {
      const result = await fn()
      await reload()
      setAsking(null); setMsg({ ok: true, text: okText(result) })
    } catch (e) {
      await reload().catch(() => {}) // someone else may have changed it in the meantime
      setAsking(null); setMsg({ ok: false, text: e.message })
    }
    setBusy(false)
  }
  const taken = takenBackOn(data, day)

  const counts = (p) => {
    const c = data.counts.find((x) => x.person_id === p.id && x.year === year && x.scope === 'anticipated')
    const v = (k) => (c ? Number(c[k]) : 0) + (changes[p.id]?.[k] ?? 0)
    return <>{v('total')} total ({theirMonth(p)}) · {v('weekdays')} wkdy · {fmt(v('weekend_blocks'))} wknd</>
  }
  const theirMonth = (p) => {
    const n = builtMonth.counts[p.id]?.total ?? 0
    return <span className={n ? 'month-days' : undefined}>{n}<span className="sr"> days</span> in {builtMonth.name.slice(0, 3)}</span>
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

      {msg && <p ref={result} className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>}
      {asking ? (
        <PickVacationDays key={asking.personId} data={data} {...asking} busy={busy} act={act} preview={preview} onCancel={() => setAsking(null)} />
      ) : !inMonth ? (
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
          {taken.map(({ personId, request, days, final }) => (
            <div key={personId} className="small">{ini(personId)}'s vacation on {short(day)} was taken back by {ini(request.taken_back_by)}.{' '}
              {!final && days.some((d) => d.day === day && !d.why) && (
                <button className="link-btn" onClick={() => { setMsg(null); setAsking({ personId, choices: days, start: [day], back: true }) }}>Put back…</button>
              )}</div>
          ))}
          <ul className="pick-list" aria-label={`Who to put on ${scope === 'package' ? dayList(fill) : long(day)}`}>
            {data.people.map((p, i) => {
              const off = whyNot(data, draft, p.id, fill)
              const already = fill.every((d) => holderOf(data, draft, d) === p.id)
              const disabled = Boolean(off) || already
              const id = `why-${p.id}`
              const vac = off ? vacationInTheWay(data, p.id, fill) : null
              return (
                <li key={p.id}>
                  <button ref={i === data.people.findIndex((x) => !whyNot(data, draft, x.id, fill)) ? first : undefined}
                    className="pick" disabled={disabled} aria-describedby={id}
                    onClick={() => onPlace(fill, p.id, kept)}>
                    <b>{p.initials}</b>
                    <span id={id} className="small">
                      {off ? <>{theirMonth(p)} · Can't: {off}</> : already ? <>{theirMonth(p)} · On it now</> : counts(p)}
                      {!off && askedForCall(p) && <span className="tag">asked for call</span>}
                    </span>
                  </button>
                  {vac?.open.length > 0 && !vac.why && (
                    <button className="link-btn" aria-label={`Take back ${dayList(vac.open)} from ${p.initials}'s vacation`}
                      onClick={() => { setMsg(null); setAsking({ personId: p.id, choices: vacationAround(data, p.id, vac.open), start: vac.open }) }}>
                      Take back {dayList(vac.open)}…</button>
                  )}
                  {vac?.why && <span className="muted small">{p.initials}: {vac.why}.</span>}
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
