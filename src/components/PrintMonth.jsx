import { useEffect, useReducer } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { monthName, parse, printedAt, printGrid } from '../dates.js'
import { holderOf } from '../build.js'

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const KINDS = [['no_call', 'no call'], ['vacation', 'vacation']] // the order in a day's box, as on the calendar

// Who's off on a day, one pill each. From the schedule and not from requests, so nothing pending is here, and time off
// someone asked to give back stays until it's released. Weekends blocked by a vacation aren't time off anyone asked for.
function pillsOn(data, d) {
  return KINDS.flatMap(([reason, words]) => [...new Set(data.unavailable.filter((u) => u.day === d && u.reason === reason).map((u) => data.peopleById[u.person_id]?.initials ?? '?'))]
    .sort().map((who) => ({ who, reason, words })))
}

// The month on paper (#12): one landscape letter page. It's always here while the calendar is open but never on the
// screen, so the Print button and Ctrl+P print the same thing: styles.css hides the app on paper and shows this.
// `draft` is the draft being built (#32), or null for the saved schedule. `buildDays` are the days built with the month,
// and `finished` whether all of them are confirmed.
export default function PrintMonth({ data, year, month, draft, buildDays, finished }) {
  const [, stamp] = useReducer((n) => n + 1, 0)
  useEffect(() => { // the time at the bottom is when it's printed, so work it out again just before
    const now = () => flushSync(stamp)
    window.addEventListener('beforeprint', now)
    return () => window.removeEventListener('beforeprint', now)
  }, [])

  const days = printGrid(year, month)
  const holder = (d) => holderOf(data, draft ?? {}, d)
  const filled = `${buildDays.filter(holder).length} of ${buildDays.length} days filled`

  // Outside #root, so everything in it can be hidden at once. The page's size is set here and not in styles.css, or the
  // app's other pages would print sideways too. No margin on the page: that's where browsers put the web address.
  return createPortal(
    <div className={`paper weeks-${days.length / 7}`}>
      <style>{'@page { size: letter landscape; margin: 0; }'}</style>
      <div className="paper-head">
        <span className="paper-month">{monthName(year, month)}</span>
        <span className="paper-status">
          {draft ? <><b className="paper-draft">DRAFT</b> {filled}</> : buildDays.length > 0 && !finished ? `Not final: ${filled}` : 'On call'}
        </span>
      </div>
      <div className="paper-cal">
        {WEEKDAYS.map((w) => <div key={w} className="paper-wk">{w}</div>)}
        {days.map((d, i) => {
          const date = parse(d)
          const out = date.getMonth() !== month
          const who = holder(d)
          const open = !who && (!out || (draft && buildDays.includes(d)))
          const pills = out ? [] : pillsOn(data, d)
          const holiday = !out && data.holidays[d]?.name.replace(' (observed)', '')
          return (
            <div key={d} data-print={d} className={`paper-day pills-${pills.length}${out ? ' out' : ''}${holiday ? ' has-hol' : ''}`}>
              <div className="paper-top">
                <span className="paper-date">{out && (i === 0 || date.getDate() === 1) ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : date.getDate()}</span>
                {holiday && <span className="paper-hol">{holiday}</span>}
              </div>
              <div className="paper-who">{who ? <b>{data.peopleById[who]?.initials ?? '?'}</b> : open && <i>Open</i>}</div>
              {pills.length > 0 && (
                <div className="paper-pills">
                  {pills.map((p) => <span key={p.reason + p.who} className={`paper-pill ${p.reason}`}>{p.who} {pills.length > 3 && p.reason === 'vacation' ? 'vac' : p.words}</span>)}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="paper-foot">Printed {printedAt(new Date())}</div>
    </div>, document.body)
}
