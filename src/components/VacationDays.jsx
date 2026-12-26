import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, short, todayIso } from '../dates.js'
import { daysOnCall, newlyBlocked } from '../timeOff.js'
import { takenBackOn, vacationAround, vacationsOn } from '../takeBack.js'
import { weekendsOpened } from '../vacation.js'

const emailed = (list) => (list.length ? ` Emailed ${list.join(', ')}.` : '')

// Choosing which days of someone's vacation to take back, or to put back (#54). The days are ticked here and outlined on
// the calendar, and it says what else changes before the one button that does it. `choices` is [{ day, why }]: a day with
// a `why` can't be ticked. `start` is ticked to begin with. `act(fn, text)` runs it, and `text` gets the answer.
export function PickVacationDays({ data, personId, choices, start, back = false, busy, act, preview, onCancel }) {
  const [ticked, setTicked] = useState(start)
  const [note, setNote] = useState('')
  const box = useRef(null)
  const who = data.peopleById[personId]?.initials ?? '?'
  const open = choices.filter((c) => !c.why).map((c) => c.day)
  const days = ticked.filter((d) => open.includes(d)).sort() // a day someone changed since drops out by itself
  const key = days.join()
  // Keyboard users land on the ticked day, or the first one, so Tab and Space carry on from there.
  useEffect(() => {
    (box.current.querySelector('input:checked') ?? box.current.querySelector('input:enabled'))?.focus({ preventScroll: true })
    box.current.scrollIntoView({ block: 'nearest' })
  }, [])
  useLayoutEffect(() => {
    preview(key ? key.split(',') : [])
    return () => preview([])
  }, [key, preview])

  const near = (back ? newlyBlocked(data, personId, days) : weekendsOpened(data, personId, days)).filter((d) => d >= todayIso())
  const keeps = back ? daysOnCall(data, personId, near) : []
  const weekend = near.filter((d) => !keeps.includes(d))
  const set = (list, on) => setTicked(on ? [...new Set([...ticked, ...list])] : ticked.filter((d) => !list.includes(d)))
  const go = () => act(() => (back ? rpc('put_back_vacation', { p_person: personId, p_days: days })
    : rpc('take_back_vacation', { p_person: personId, p_days: days, p_note: note || null })),
  (result) => (back ? `Put back ${dayList(days)}. ${who} is off then again.` : `Took back ${dayList(days)} from ${who}'s vacation.`) + emailed(result.emailed))

  return (
    <div className="confirm overrule" role="group" ref={box} aria-label={`${back ? 'Put back' : 'Take back'} days of ${who}'s vacation`}>
      <fieldset className="day-choices">
        <legend className="small">Days to {back ? 'put back' : `take back from ${who}'s vacation`}</legend>
        <div className="day-choices-list">
          {open.length > 1 && (
            <label className="whole"><input type="checkbox" checked={open.every((d) => days.includes(d))} onChange={(e) => set(open, e.target.checked)} /> All {open.length} days</label>
          )}
          <div className="days">
            {choices.map(({ day, why }) => (
              <label key={day}><input type="checkbox" disabled={Boolean(why)} checked={days.includes(day)} onChange={(e) => set([day], e.target.checked)} />
                {short(day)}{why && ` (${why})`}</label>
            ))}
          </div>
        </div>
      </fieldset>
      <div role="status" className="small">
        {days.length === 0 ? <p>Tick at least one day.</p> : back ? (
          <>
            <p>{who} will be off <b>{dayList(days)}</b> again{weekend.length > 0 && <>, and off call {dayList(weekend)}</>}.</p>
            {keeps.length > 0 && <p>{who} is on call {dayList(keeps)}, next to it, and keeps that call.</p>}
          </>
        ) : (
          <>
            <p>{who} can be put on call again <b>{dayList(days)}</b>{weekend.length > 0 && <>, and {dayList(weekend)}, which the vacation blocks now</>}.
              {weekend.length === 0 && ' No weekend opens.'}{open.length === days.length && open.length === choices.length ? '' : ' The rest of the vacation stays.'}</p>
            <p>Nobody is put on call by this.</p>
          </>
        )}
      </div>
      {!back && <label className="small">Note to {who} (optional)<input value={note} onChange={(e) => setNote(e.target.value)} /></label>}
      <div className="btn-row">
        <button className={`btn ${back ? 'primary' : 'danger'}`} disabled={busy || days.length === 0} onClick={go}>
          {back ? 'Put back' : 'Take back'} {days.length > 1 ? `${days.length} days` : days.length ? short(days[0]) : ''}</button>
        <button className="btn" onClick={onCancel}>Leave as is</button>
      </div>
    </div>
  )
}

// Other people's vacation on this day, in the day pop-up for a scheduler: what's approved, with the button to take days
// back, and what was taken back, with the button to put days back. `onAsking` hears whether days are being ticked.
export default function VacationDays({ data, day, act, busy, preview, onAsking }) {
  const [asking, setAsking] = useState(null) // whose: 'take <id>' or 'back <id>'
  useEffect(() => onAsking(Boolean(asking)), [asking, onAsking])
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const on = vacationsOn(data, day)
  const taken = takenBackOn(data, day)
  if (on.length + taken.length === 0) return null
  const pick = (props) => <PickVacationDays data={data} busy={busy} preview={preview} onCancel={() => setAsking(null)}
    act={(fn, text) => { setAsking(null); act(fn, text) }} {...props} />
  return (
    <div className="mine-box">
      <h3>Vacation</h3>
      <ul className="plain">
        {on.map(({ personId, request: r }) => {
          const choices = vacationAround(data, personId, [day])
          const here = choices.find((c) => c.day === day)
          const passed = day < todayIso()
          return (
            <li key={personId} className="req-line">
              <span><b>{ini(personId)} vacation</b> · {dayList(passed ? r.days : choices.map((c) => c.day))}</span>
              <span className="status approved vacation">Approved{r.decided_by && ` by ${ini(r.decided_by)}`}</span>
              {r.put_back_by && <span className="muted small">{here?.why ? `${here.why}.` : `Put back by ${ini(r.put_back_by)}.`}</span>}
              {asking === `take ${personId}` ? pick({ personId, choices, start: here && !here.why ? [day] : [] })
                : !passed && choices.some((c) => !c.why) && <button className="link-btn" disabled={busy} aria-label={`Take back days of ${ini(personId)}'s vacation`} onClick={() => setAsking(`take ${personId}`)}>Take back vacation days</button>}
            </li>
          )
        })}
        {taken.map(({ personId, request: r, days, final }) => {
          const here = days.find((d) => d.day === day)
          return (
            <li key={`back ${personId}`} className="req-line">
              <span><b>{ini(personId)} vacation</b> · {dayList(days.map((d) => d.day))}</span>
              <span className="status taken_back">Taken back by {ini(r.taken_back_by)}</span>
              {r.taken_back_note && <span className="muted small">“{r.taken_back_note}”</span>}
              {final && <span className="muted small">The chair's decision is final, so only the chair can put it back.</span>}
              {!final && here?.why && <span className="muted small">{ini(personId)} {here.why === 'on call then' ? 'is on call then' : here.why}, so {short(day)} can't be put back.</span>}
              {!final && (asking === `back ${personId}` ? pick({ personId, choices: days, back: true, start: here.why ? [] : [day] })
                : days.some((d) => !d.why) && <button className="link-btn" disabled={busy} aria-label={`Put back days of ${ini(personId)}'s vacation`} onClick={() => setAsking(`back ${personId}`)}>Put back vacation days</button>)}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
