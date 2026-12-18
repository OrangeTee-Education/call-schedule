import { useCallback, useEffect, useState } from 'react'
import { monthGrid, monthName, todayIso, requestDeadline, long, parse } from '../dates.js'
import { daysGivenUp, waitingInMonth } from '../timeOff.js'
import { RequestChip, StatusChip } from './Chip.jsx'
import CountsTable from './CountsTable.jsx'
import DayPanel from './DayPanel.jsx'
import DayPopup from './DayPopup.jsx'
import WaitingList from './WaitingList.jsx'
import { opensFor, toDecide } from './Approvals.jsx'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function currentMonth() {
  const t = parse(todayIso())
  return { y: t.getFullYear(), m: t.getMonth() }
}

// The day a request's tag shows on to open it from elsewhere: its first day still to come that it shows on, else its first.
function dayToOpen(data, r) {
  const shows = r.days.filter((d) => !daysGivenUp(data, r).includes(d))
  return shows.find((d) => d >= todayIso()) ?? shows[0] ?? r.days[0]
}

// `month` is the month someone moved to ({ y, m }), or null to show the current one. App.jsx keeps it, so it's still
// there after a look at another page. `isScheduler` also shows the notice about requests to decide.
// `focus` ({ id }) asks to open that request on the calendar: from the Approvals page, Enter schedule, a link, or
// "Next" after deciding one (`openRequest`).
export default function CalendarPage({ data, reload, month: movedTo, setMonth, openCounts, isScheduler, focus, focusDone, openRequest }) {
  const view = movedTo ?? currentMonth()
  const [open, setOpen] = useState(null) // the day whose pop-up is open: { day, anchor, requestId }
  const [pending, setPending] = useState(null) // a request to open once its month is on screen: { day, requestId }
  const [scope, setScope] = useState('anticipated')
  const [preview, setPreview] = useState([]) // days outlined while someone is deciding whether to overrule

  const close = useCallback(() => setOpen(null), [])

  // Go to the request's month, then open its day once that month is on screen.
  useEffect(() => {
    const r = focus && data.requests.find((x) => x.id === focus.id)
    if (!r) return
    const d = dayToOpen(data, r)
    setOpen(null)
    setMonth({ y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)) - 1 })
    setPending({ day: d, requestId: r.id })
    focusDone()
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps -- only when asked, not on every reload
  useEffect(() => {
    if (!pending) return
    const anchor = document.querySelector(`.day[data-day="${pending.day}"]`)
    if (!anchor) return
    setPending(null)
    anchor.scrollIntoView({ block: 'nearest' })
    setOpen({ day: pending.day, anchor, requestId: pending.requestId })
  })

  const move = (k) => {
    close()
    setMonth((was) => {
      const { y, m } = was ?? currentMonth()
      const d = new Date(y, m + k, 1)
      return { y: d.getFullYear(), m: d.getMonth() }
    })
  }

  const days = monthGrid(view.y, view.m)
  const firstOfMonth = `${view.y}-${String(view.m + 1).padStart(2, '0')}-01`
  const deadlineDay = data.settings[view.y]?.request_deadline_day ?? 15
  const deadline = requestDeadline(firstOfMonth, deadlineDay)
  const accepting = todayIso() <= deadline
  const initials = (id) => data.peopleById[id]?.initials ?? '?'
  const waiting = isScheduler ? waitingInMonth(data, firstOfMonth.slice(0, 7)) : []
  const focused = open?.requestId ? data.requests.find((r) => r.id === open.requestId) : null
  const month = monthName(view.y, view.m).split(' ')[0]
  const entered = days.filter((d) => d.startsWith(firstOfMonth.slice(0, 7))).every((d) => data.assignments[d]?.source === 'confirmed')
  const countYear = data.counts.some((c) => c.year === view.y) ? view.y : 2027

  return (
    <div className="stack">
      <div className="toolbar">
        <div className="month-nav">
          <button className="icon-btn" aria-label="Previous month" onClick={() => move(-1)}>‹</button>
          <h1 className="month-title">{monthName(view.y, view.m)}</h1>
          <button className="icon-btn" aria-label="Next month" onClick={() => move(1)}>›</button>
          <span className={accepting ? 'deadline open' : 'deadline closed'}>
            {accepting ? `Requests for ${monthName(view.y, view.m).split(' ')[0]} close ${long(deadline)}` : 'Requests closed · changes are swaps'}
          </span>
        </div>
        <div className="key">
          <span className="key-title">Key</span>
          <StatusChip status="pending">Pending</StatusChip>
          <StatusChip status="approved" type="call">Approved call</StatusChip>
          <StatusChip status="approved" type="no_call">Approved no call</StatusChip>
          <span className="muted">Top: on call · Middle: requests · Bottom: vacation</span>
        </div>
      </div>

      {waiting.length > 0 && (
        <section className="todo" aria-label={`Requests to decide for ${month}`}>
          <h2>{waiting.length} {waiting.length === 1 ? 'request' : 'requests'} to decide {entered ? `in ${month}` : `before ${month} can be entered`}</h2>
          <WaitingList requests={waiting} data={data} openRequest={openRequest} />
        </section>
      )}

      <div className="layout">
        <section aria-label={`${monthName(view.y, view.m)} calendar`} className="cal-wrap">
          <div className="cal">
            {WEEKDAYS.map((w) => <div key={w} className="wk">{w}</div>)}
            {days.map((d) => {
              const out = parse(d).getMonth() !== view.m
              const a = data.assignments[d]
              const hol = data.holidays[d]
              const reqs = data.activeRequests.filter((r) => r.type !== 'vacation' || r.status !== 'approved').filter((r) => r.days.includes(d) && !daysGivenUp(data, r).includes(d))
              const vac = [...new Set(data.unavailable.filter((u) => u.day === d && u.reason === 'vacation').map((u) => initials(u.person_id)))]
              const cls = 'day' + (out ? ' out' : '') + (open?.day === d ? ' sel' : '') + (preview.includes(d) ? ' preview' : '') + (d === todayIso() ? ' today' : '')
              // Clicking a tag that opens its request (#44) opens the day at that request; anywhere else, just the day.
              const click = (e) => {
                const requestId = e.target.closest('[data-request]')?.dataset.request ?? null
                if (open?.day === d && !requestId) setOpen(null)
                else setOpen({ day: d, anchor: e.currentTarget, requestId })
              }
              return (
                <button key={d} className={cls} onClick={click} data-day={d}
                  aria-haspopup="dialog" aria-expanded={open?.day === d}
                  aria-label={`${long(d)}${a ? `, on call ${initials(a.person_id)}` : ', open'}`}>
                  <span className="dn"><span>{parse(d).getDate()}</span>{hol && <span className="hol">{hol.name.replace(' (observed)', '')}</span>}</span>
                  {a ? <span className={'who' + (a.source === 'committed' ? ' committed' : '')}>{initials(a.person_id)}</span>
                    : !out && <span className="open-slot">Open</span>}
                  {reqs.length > 0 && (
                    <span className="chips">
                      {reqs.map((r) => <RequestChip key={r.id} request={r} initials={initials(r.person_id)} opens={Boolean(opensFor(r, data))} />)}
                    </span>
                  )}
                  {vac.length > 0 && <span className="vac">Vacation: <b>{vac.join(', ')}</b></span>}
                </button>
              )
            })}
          </div>
          <p className="muted small">Click any day to request call or no call, or to delete a request.{isScheduler && ' Click a red tag to decide that request.'} A weekend call request covers Fri–Sun plus the Monday before and Thursday after, and so does a call request on that Monday or Thursday. Committed days not yet confirmed show in lighter type.</p>
        </section>

        <aside className="side">
          <div className="card">
            <div className="card-head">
              <h2>{countYear} counts</h2>
              <div className="seg" role="group" aria-label="Which counts">
                <button className={scope === 'anticipated' ? 'on' : ''} aria-pressed={scope === 'anticipated'} onClick={() => setScope('anticipated')}>Anticipated</button>
                <button className={scope === 'actual' ? 'on' : ''} aria-pressed={scope === 'actual'} onClick={() => setScope('actual')}>Actual</button>
              </div>
            </div>
            <CountsTable data={data} year={countYear} scope={scope} highlight={focused?.person_id} />
            <p className="muted small">
              {scope === 'anticipated' ? 'Confirmed days plus approved commitments.' : 'Confirmed days only.'} Weekend target: four people at 9, two at 8.
            </p>
            <button className="link-btn strong" onClick={openCounts}>Full day-of-week breakdown →</button>
          </div>
        </aside>
      </div>

      {open && (
        <DayPopup anchor={open.anchor} label={long(open.day)} onClose={close}>
          <DayPanel key={`${open.day} ${open.requestId}`} data={data} day={open.day} reload={reload} preview={setPreview}
            onClose={() => { close(); open.anchor.focus() }} requestId={open.requestId}
            onPick={(requestId) => setOpen({ ...open, requestId })} next={toDecide(data)[0] ?? null}
            onOpen={(id) => openRequest(id)} shown={days} />
        </DayPopup>
      )}
    </div>
  )
}
