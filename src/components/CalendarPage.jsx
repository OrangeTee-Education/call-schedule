import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { monthGrid, monthName, todayIso, requestDeadline, long, parse, dayList, daysBetween, scheduleMonth } from '../dates.js'
import { daysGivenUp, waitingInMonth } from '../timeOff.js'
import { countChanges, holderOf, monthDays, place, placedText, problemsIn, tidy, waitingOn } from '../build.js'
import { RequestChip, StatusChip } from './Chip.jsx'
import CountsTable from './CountsTable.jsx'
import DayPanel from './DayPanel.jsx'
import DayPopup from './DayPopup.jsx'
import BuildBar from './BuildBar.jsx'
import BuildPanel from './BuildPanel.jsx'
import WaitingList from './WaitingList.jsx'
import VacationAsk, { VacationBar } from './VacationAsk.jsx'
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
// `building` is true while a scheduler builds the month on screen (#32): clicking a day puts someone on it in a draft
// only they can see, and Save shows the month to everyone.
// `focus` ({ id }) asks to open that request on the calendar: from the Approvals page, the bar while building a month, a link, or
// "Next" after deciding one (`openRequest`).
export default function CalendarPage({ data, reload, month: movedTo, setMonth, openCounts, isScheduler, building, setBuilding, focus, focusDone, openRequest }) {
  const view = movedTo ?? currentMonth()
  const [open, setOpen] = useState(null) // the day whose pop-up is open: { day, anchor, requestId }
  const [pending, setPending] = useState(null) // a request to open once its month is on screen: { day, requestId }
  const [scope, setScope] = useState('anticipated')
  const [preview, setPreview] = useState([]) // days outlined while someone is deciding whether to overrule

  // Asking for vacation (#40): { first, over, last, just, sent, note }. `first` is where it started, `over` the day under the mouse or the
  // keyboard, and `last` the day that was clicked, which opens the pop-up. Null when nobody is picking.
  const [vacation, setVacation] = useState(null)

  const close = useCallback(() => setOpen(null), [])
  const repick = useCallback(() => { setOpen(null); setVacation((v) => v && { first: v.first, note: v.note }) }, [])
  // Asked for just the one day, or already sent: no last day to pick, so closing the pop-up ends it and days work as usual.
  const settled = Boolean(vacation?.just || vacation?.sent)
  const leaveVacation = useCallback(() => { setOpen(null); setVacation(null) }, [])
  const cancelVacation = useCallback(() => {
    const back = document.querySelector(`.day[data-day="${vacation?.last ?? vacation?.first}"]`)
    setOpen(null); setVacation(null)
    back?.focus({ preventScroll: true })
  }, [vacation])
  // Esc backs out. With the pop-up open, its own Esc goes back to picking first.
  const picking = Boolean(vacation) && !open
  useEffect(() => {
    if (!picking) return
    const onKey = (e) => { if (e.key === 'Escape') cancelVacation() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [picking, cancelVacation])
  // Only a real mouse or the keyboard: on a phone, a tap would otherwise highlight whatever day ends up under the finger.
  const follow = (d) => setVacation((v) => (!v || v.over === d ? v : { ...v, over: d }))
  const vacEnd = vacation && (vacation.last ?? vacation.over ?? vacation.first)
  const vacDays = vacation ? daysBetween(...[vacation.first, vacEnd].sort()) : []
  const ym = `${view.y}-${String(view.m + 1).padStart(2, '0')}`

  // ---------- Building the month (#32) ----------
  const [draft, setDraft] = useState({})
  const [undo, setUndo] = useState([])
  const [last, setLast] = useState('')
  const [draftState, setDraftState] = useState('')
  const [buildMsg, setBuildMsg] = useState(null) // { ok, text }
  const [busy, setBusy] = useState(false)
  const saving = useRef(Promise.resolve())
  const buildDays = useMemo(() => monthDays(ym, data), [ym, data.holidays, data.settings]) // eslint-disable-line react-hooks/exhaustive-deps
  const inBuild = useMemo(() => new Set(buildDays), [buildDays])

  // Start from the draft kept in the database, when building starts or moves to another month.
  useEffect(() => {
    if (!building) return
    setDraft(tidy(data, data.drafts[ym]?.days ?? {}))
    setUndo([]); setLast(''); setDraftState(data.drafts[ym] ? 'Picked up where you left off.' : '')
  }, [building, ym]) // eslint-disable-line react-hooks/exhaustive-deps -- not on every reload, or it would undo your clicks
  // When the schedule changes underneath (someone approves the same thing), drop what the draft no longer changes.
  useEffect(() => { if (building) setDraft((d) => tidy(data, d)) }, [data, building])

  // Keep the draft in the database after every change, one save at a time, so nothing is lost if the page closes.
  const keep = useCallback((next) => {
    const month = `${ym}-01`
    setDraftState('Saving your draft…')
    saving.current = saving.current.then(() => rpc('save_draft', { p_month: month, p_days: next }))
      .then(() => setDraftState('Draft saved.'), (e) => setDraftState(`Couldn't save your draft: ${e.message}`))
  }, [ym])
  const change = useCallback((next, message) => {
    setUndo((u) => [...u, { draft, last }])
    setDraft(next); setLast(message); setBuildMsg(null)
    keep(next)
  }, [draft, last, keep])

  const startBuilding = () => { close(); setVacation(null); setBuildMsg(null); setBuilding(true) }
  const stopBuilding = () => { close(); setBuilding(false) }

  async function saveMonth() {
    setBusy(true); setBuildMsg(null)
    try {
      await saving.current
      const result = await rpc('save_month', { p_month: `${ym}-01`, p_days: draft })
      setBuilding(false); setDraft({}); setUndo([]); setLast('')
      setBuildMsg({ ok: true, text: `${monthName(view.y, view.m)} is saved. Everyone can see it now.${result.emailed.length ? ` Emailed ${result.emailed.join(', ')} about the days they lost.` : ''}` })
    } catch (e) {
      setBuildMsg({ ok: false, text: e.message })
    }
    await reload()
    setBusy(false)
  }

  // Go to the request's month, then open its day once that month is on screen.
  useEffect(() => {
    const r = focus && data.requests.find((x) => x.id === focus.id)
    if (!r) return
    const d = dayToOpen(data, r)
    setOpen(null)
    setVacation(null)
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
    if (settled) leaveVacation()
    else if (vacation) repick()
    else close()
    setBuildMsg(null)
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
  const waiting = !isScheduler ? [] : building ? waitingOn(data, buildDays) : waitingInMonth(data, firstOfMonth.slice(0, 7))
  const focused = open?.requestId ? data.requests.find((r) => r.id === open.requestId) : null
  const month = monthName(view.y, view.m).split(' ')[0]
  const entered = buildDays.length > 0 && buildDays.every((d) => data.assignments[d]?.source === 'confirmed')
  const countYear = data.counts.some((c) => c.year === view.y) ? view.y : 2027
  const changes = building && scope === 'anticipated' ? countChanges(data, draft, countYear) : null
  const problemDays = building ? new Set(problemsIn(data, draft).map((p) => p.day)) : new Set()
  const myDraft = data.drafts[ym]
  const lastSave = data.monthSaves.filter((x) => x.month.startsWith(ym)).at(-1)
  const staleBy = building && myDraft && lastSave && lastSave.saved_by !== data.me.id && lastSave.saved_at > myDraft.started_at ? lastSave : null
  const buildLabel = myDraft ? `Continue building ${month}` : entered ? `Change ${month}` : `Build ${month}`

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
          {isScheduler && !building && <button className="btn primary" onClick={startBuilding}>{buildLabel}</button>}
        </div>
        <div className="key">
          <span className="key-title">Key</span>
          <StatusChip status="pending">Pending</StatusChip>
          <StatusChip status="approved" type="call">Approved call</StatusChip>
          <StatusChip status="approved" type="no_call">Approved no call</StatusChip>
          <span className="muted">Top: on call · Middle: requests · Bottom: vacation</span>
        </div>
      </div>

      {buildMsg && !building && <p className={buildMsg.ok ? 'ok banner' : 'error lines'} role="status">{buildMsg.text}</p>}
      {building && (
        <BuildBar data={data} draft={draft} days={buildDays} waiting={waiting} monthLabel={monthName(view.y, view.m)} last={last}
          canUndo={undo.length > 0} busy={busy} error={buildMsg && !buildMsg.ok ? buildMsg.text : ''} draftState={draftState}
          openRequest={openRequest} staleBy={staleBy}
          onUndo={() => { const u = undo.at(-1); setUndo(undo.slice(0, -1)); setDraft(u.draft); setLast(u.last ? `Undone. ${u.last}` : 'Undone.'); keep(u.draft) }}
          onStartOver={() => change({}, 'Started over.')}
          onSave={saveMonth} onStop={stopBuilding} />
      )}

      {vacation && !vacation.last && <VacationBar first={vacation.first} onCancel={cancelVacation} />}
      {!building && waiting.length > 0 && (
        <section className="todo" aria-label={`Requests to decide for ${month}`}>
          <h2>{waiting.length} {waiting.length === 1 ? 'request' : 'requests'} to decide {entered ? `in ${month}` : `before ${month} can be saved`}</h2>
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
              const holder = building ? holderOf(data, draft, d) : a?.person_id
              const changed = building && draft[d] !== undefined
              const built = building && inBuild.has(d)
              const hol = data.holidays[d]
              const reqs = data.activeRequests.filter((r) => r.type !== 'vacation' || r.status !== 'approved').filter((r) => r.days.includes(d) && !daysGivenUp(data, r).includes(d)
                // While building, an approved call the draft gives to someone else stops showing there, as it will once saved.
                && !(changed && r.status === 'approved' && r.type === 'call' && r.person_id !== draft[d]))
              const vac = [...new Set(data.unavailable.filter((u) => u.day === d && u.reason === 'vacation').map((u) => initials(u.person_id)))]
              const cls = 'day' + (out ? ' out' : '') + (open?.day === d ? ' sel' : '') + (preview.includes(d) || vacDays.includes(d) ? ' preview' : '') + (d === todayIso() ? ' today' : '')
                + (building ? (built ? ' in-build' : ' not-build') : '') + (problemDays.has(d) ? ' problem' : '')
              // Clicking a tag that opens its request (#44) opens the day at that request; anywhere else, just the day.
              const click = (e) => {
                if (vacation && !settled) { // the last day of a vacation (#40), whatever tag is on it
                  setVacation({ first: vacation.first, last: d, note: vacation.note })
                  setOpen({ day: d, anchor: e.currentTarget, requestId: null })
                  return
                }
                setVacation(null)
                const requestId = e.target.closest('[data-request]')?.dataset.request ?? null
                if (open?.day === d && !requestId) setOpen(null)
                else setOpen({ day: d, anchor: e.currentTarget, requestId })
              }
              return (
                <button key={d} className={cls} onClick={click} data-day={d}
                  onPointerMove={picking ? (e) => { if (e.pointerType === 'mouse') follow(d) } : undefined}
                  onFocus={picking ? () => follow(d) : undefined}
                  aria-haspopup="dialog" aria-expanded={open?.day === d}
                  aria-label={`${long(d)}${holder ? `, on call ${initials(holder)}${changed ? ' in your draft' : ''}` : ', open'}${picking ? ', choose as your last day off' : ''}`}>
                  <span className="dn"><span>{parse(d).getDate()}</span>{hol && <span className="hol">{hol.name.replace(' (observed)', '')}</span>}</span>
                  {holder ? (
                    <span className={'who' + (changed ? ' draft' : a?.source === 'committed' ? ' committed' : '')}>
                      {initials(holder)}
                      {changed && a && <span className="was"> was {initials(a.person_id)}</span>}
                    </span>
                  ) : (built || (!building && !out)) && <span className={'open-slot' + (built ? ' to-fill' : '')}>Open</span>}
                  {building && !built && !out && <span className="built-with">with {monthName(Number(scheduleMonth(d, data.holidays).slice(0, 4)), Number(scheduleMonth(d, data.holidays).slice(5)) - 1).split(' ')[0]}</span>}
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
          {building ? (
            <p className="muted small">Click any day to put someone on it. A weekend, or the Monday before or Thursday after it, fills the whole package; you can also choose just that day. Days in your draft are in blue. Approved call and holiday sign-ups are never filled over, but you can click one to give it to someone else. Click a red tag to decide that request.</p>
          ) : <p className="muted small">Click any day to request call, no call or vacation, or to take back a request.{isScheduler && ' Click a red tag to decide that request.'} A weekend call request covers Fri–Sun plus the Monday before and Thursday after, and so does a call request on that Monday or Thursday. Committed days not yet confirmed show in lighter type.</p>}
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
            <CountsTable data={data} year={countYear} scope={scope} highlight={focused?.person_id} changes={changes} />
            <p className="muted small">
              {scope === 'anticipated' ? `Confirmed days plus approved commitments${building ? ', plus your draft: the small numbers show what it changes' : ''}.` : `Confirmed days only${building ? ', so your draft doesn\'t show here until you save' : ''}.`} Weekend target: four people at 9, two at 8.
            </p>
            <button className="link-btn strong" onClick={openCounts}>Full day-of-week breakdown →</button>
          </div>
        </aside>
      </div>

      {open && building && !open.requestId && (
        <DayPopup anchor={open.anchor} label={long(open.day)} onClose={close}>
          <BuildPanel key={`${open.day} ${JSON.stringify(draft)}`} data={data} draft={draft} day={open.day} inMonth={inBuild.has(open.day)}
            buildingYm={ym} year={countYear} preview={setPreview}
            onPick={(requestId) => setOpen({ ...open, requestId })}
            onClose={() => { close(); open.anchor.focus() }}
            onPlace={(fill, personId, kept) => {
              change(place(data, draft, fill, personId), personId
                ? `${placedText(data, personId, fill)}.${kept.filter((k) => k.who).map((k) => ` ${initials(k.who)} keeps ${dayList([k.day])}.`).join('')}`
                : `${dayList(fill)}: back as ${data.assignments[fill[0]] ? `${initials(data.assignments[fill[0]].person_id)} had it` : 'open'}.`)
              close(); open.anchor.focus()
            }} />
        </DayPopup>
      )}
      {/* one pop-up for both, so going from the day to its vacation doesn't count as a click outside */}
      {open && !(building && !open.requestId) && (
        <DayPopup anchor={open.anchor} label={vacation ? 'Request vacation' : long(open.day)} onClose={!vacation ? close : settled ? leaveVacation : repick}>
          {vacation ? (
            <VacationAsk data={data} first={vacation.first} last={vacation.last} firstNote={vacation.note} reload={reload} onCancel={cancelVacation}
              onSent={() => setVacation((v) => v && { ...v, sent: true })} onRepick={() => { repick(); open.anchor.focus({ preventScroll: true }) }} />
          ) : <DayPanel key={`${open.day} ${open.requestId}`} data={data} day={open.day} reload={reload} preview={setPreview}
            onClose={() => { close(); open.anchor.focus() }} requestId={open.requestId}
            onPick={(requestId) => setOpen({ ...open, requestId })} next={toDecide(data)[0] ?? null}
            onOpen={(id) => openRequest(id)} shown={days}
            onVacation={(just, note) => {
              if (just) { setVacation({ first: open.day, last: open.day, just, note }); return }
              setOpen(null); setVacation({ first: open.day, note }); open.anchor.focus({ preventScroll: true })
            }} />}
        </DayPopup>
      )}
    </div>
  )
}
