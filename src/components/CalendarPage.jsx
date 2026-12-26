import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { iso, monthGrid, monthName, phoneGrid, todayIso, requestDeadline, long, parse, dayList, scheduleMonth } from '../dates.js'
import { daysGivenUp, waitingInMonth } from '../timeOff.js'
import { countChanges, holderOf, monthCounts, monthDays, place, placedText, problemsIn, tidy, waitingOn } from '../build.js'
import { RequestChip, StatusChip, Words } from './Chip.jsx'
import CountsTable from './CountsTable.jsx'
import DayPanel from './DayPanel.jsx'
import DayPopup from './DayPopup.jsx'
import BuildBar from './BuildBar.jsx'
import BuildPanel from './BuildPanel.jsx'
import WaitingList, { WaitingFold } from './WaitingList.jsx'
import PrintMonth from './PrintMonth.jsx'
import VacationCard, { BOTTOM } from './VacationCard.jsx'
import { vacationAsk, whyNot } from '../vacation.js'
import { swapDays } from '../swaps.js'
import { opensFor, toDecide } from './Approvals.jsx'
import { isPhone, usePhone } from '../phone.js'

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
// "Next" after deciding one (`openRequest`). `focus` ({ month }) just shows that month, for the link in a reminder email (#7).
// `openHistory('2027-04')` goes to the History page at that month, from a day's own history (#8).
// `focus` ({ swap }) opens that swap offer (#75) at its first day, passed or not, from My requests or a swap email.
export default function CalendarPage({ data, reload, month: movedTo, setMonth, openCounts, isScheduler, building, setBuilding, keepDraft, focus, focusDone, openRequest, openHistory }) {
  const view = movedTo ?? currentMonth()
  const phone = usePhone()
  const [open, setOpen] = useState(null) // the day whose pop-up is open: { day, anchor, requestId, swapId }
  const [pending, setPending] = useState(null) // a request or swap to open once its month is on screen: { day, requestId, swapId }
  const [scope, setScope] = useState('anticipated')
  const countsCard = useRef(null) // while building, the pop-up stays off it (#74)
  const popupSpot = useRef(null) // where the open day's pop-up was dragged to, until it closes (#74, #75): see DayPopup.jsx
  useEffect(() => { if (!open) popupSpot.current = null }, [open])
  // The days the open pop-up is about, outlined. Each pop-up sets them in useLayoutEffect, so they're drawn with it and not just after.
  const [preview, setPreview] = useState([])

  // Asking for vacation (#40): { start, days, note, refused, sent }. `start` is the day it was asked from, `days` the ones
  // clicked so far, and `refused` why the last one couldn't be picked. Null when nobody is asking.
  const [vacation, setVacation] = useState(null)
  const picking = Boolean(vacation) && !vacation.sent

  const close = useCallback(() => setOpen(null), [])
  const leaveVacation = useCallback(() => {
    const back = document.querySelector(`.day[data-day="${vacation?.start}"]`)
    setVacation(null)
    back?.focus({ preventScroll: true })
  }, [vacation])
  useEffect(() => { // Esc backs out
    if (!vacation) return
    const onKey = (e) => { if (e.key === 'Escape') leaveVacation() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [vacation, leaveVacation])
  const vacDays = picking ? vacation.days : []
  // `ask` leaves out a day that's already in a request, so "not sent" goes away the moment Send brings the real pill in.
  const { ask: notSent, blocked: vacBlocks } = vacationAsk(data, data.me.id, vacDays)
  const startVacation = (day, note, anchor) => {
    close()
    setVacation({ start: day, days: whyNot(vacationAsk(data, data.me.id, [day])) ? [] : [day], note })
    anchor.focus({ preventScroll: true })
    if (window.matchMedia(BOTTOM).matches) anchor.scrollIntoView({ block: 'center', inline: 'nearest' }) // above the card
  }
  // One click picks a day, and another takes it out.
  const toggleVacation = (d) => {
    const refused = vacDays.includes(d) ? '' : whyNot(vacationAsk(data, data.me.id, [d]))
    const days = vacDays.includes(d) ? vacDays.filter((x) => x !== d) : refused ? vacDays : [...vacDays, d]
    setVacation({ ...vacation, days, refused })
  }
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
  const noneBefore = building && monthDays(iso(new Date(view.y, view.m - 1, 1)).slice(0, 7), data).length === 0 // 2026 is only to look at (#66)
  const inBuild = useMemo(() => new Set(buildDays), [buildDays])

  // Start from the draft kept in the database, when building starts or moves to another month. As a layout effect, it's in
  // before the month is drawn; otherwise the days show as open for an instant (#75).
  useLayoutEffect(() => {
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
    const saved = keepDraft(ym, next)
    saving.current = saving.current.then(() => rpc('save_draft', { p_month: month, p_days: next }))
      .then(() => setDraftState('Draft saved.'), (e) => setDraftState(`Couldn't save your draft: ${e.message}`))
      .then(saved)
  }, [ym, keepDraft])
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
      if (isPhone()) window.scrollTo({ top: 0 }) // Save is at the bottom there, and this shows at the top (#11)
    } catch (e) {
      setBuildMsg({ ok: false, text: e.message })
    }
    await reload()
    setBusy(false)
  }

  // Go to the request's month, then open its day once that month is on screen. Or just to a month (#7).
  useEffect(() => {
    if (focus?.month) {
      close()
      setVacation(null)
      setMonth({ y: Number(focus.month.slice(0, 4)), m: Number(focus.month.slice(5, 7)) - 1 })
      focusDone()
      return
    }
    const s = focus?.swap && data.swaps.find((x) => x.id === focus.swap)
    const r = focus && data.requests.find((x) => x.id === focus.id)
    if (s) openOn(swapDays(s)[0], { swapId: s.id })
    else if (r) openOn(dayToOpen(data, r), { requestId: r.id })
    else return
    focusDone()
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps -- only when asked, not on every reload
  // Show a day's month, then open its pop-up at a request or a swap offer.
  const openOn = (d, what) => {
    setOpen(null)
    setVacation(null)
    setMonth({ y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)) - 1 })
    setPending({ day: d, ...what })
  }
  useEffect(() => {
    if (!pending) return
    const anchor = document.querySelector(`.day[data-day="${pending.day}"]`)
    if (!anchor) return
    setPending(null)
    anchor.scrollIntoView({ block: 'nearest' })
    setOpen({ ...pending, anchor })
  })

  const move = (k) => {
    close()
    if (vacation?.sent) setVacation(null)
    setBuildMsg(null)
    setMonth((was) => {
      const { y, m } = was ?? currentMonth()
      const d = new Date(y, m + k, 1)
      return { y: d.getFullYear(), m: d.getMonth() }
    })
  }

  const days = phone ? phoneGrid(view.y, view.m, data.holidays) : monthGrid(view.y, view.m)
  const firstOfMonth = `${view.y}-${String(view.m + 1).padStart(2, '0')}-01`
  const deadlineDay = data.settings[view.y]?.request_deadline_day ?? 15
  const deadline = requestDeadline(firstOfMonth, deadlineDay)
  const accepting = todayIso() <= deadline
  const initials = (id) => data.peopleById[id]?.initials ?? '?'
  const waiting = !isScheduler ? [] : building ? waitingOn(data, buildDays) : waitingInMonth(data, firstOfMonth.slice(0, 7))
  const focused = open?.requestId ? data.requests.find((r) => r.id === open.requestId) : null
  const month = monthName(view.y, view.m).split(' ')[0]
  const entered = buildDays.length > 0 && buildDays.every((d) => data.assignments[d]?.source === 'confirmed')
  const countYear = view.y // the counts are always for the whole year of the month on screen (#66)
  const draftChanges = building ? countChanges(data, draft, countYear) : null
  const changes = scope === 'anticipated' ? draftChanges : null
  const builtMonth = building ? { name: month, counts: monthCounts(data, draft, buildDays.filter((d) => Number(d.slice(0, 4)) === countYear)) } : null // each person's days in it (#74), this year's only, so they add up to the counts
  const nextYear = buildDays.filter((d) => Number(d.slice(0, 4)) > countYear) // the Dec 31 weekend's days in January
  const problemDays = building ? new Set(problemsIn(data, draft).map((p) => p.day)) : new Set()
  const myDraft = data.drafts[ym]
  const lastSave = data.monthSaves.filter((x) => x.month.startsWith(ym)).at(-1)
  const staleBy = building && myDraft && lastSave && lastSave.saved_by !== data.me.id && lastSave.saved_at > myDraft.started_at ? lastSave : null
  const builtWith = (d) => { // the month a day is built with: "January"
    const [y, m] = scheduleMonth(d, data.holidays).split('-').map(Number)
    return monthName(y, m - 1).split(' ')[0]
  }
  const buildLabel = myDraft ? `Continue building ${month}` : entered ? `Change ${month}` : `Build ${month}`

  const printButton = <button className="btn" onClick={() => window.print()}>Print</button> // what it prints is in PrintMonth.jsx (#12)

  const counts = (
    <>
      <div className="card-head">
        <h2>{countYear} counts</h2>
        <div className="seg" role="group" aria-label="Which counts">
          <button className={scope === 'anticipated' ? 'on' : ''} aria-pressed={scope === 'anticipated'} onClick={() => setScope('anticipated')}>Anticipated</button>
          <button className={scope === 'actual' ? 'on' : ''} aria-pressed={scope === 'actual'} onClick={() => setScope('actual')}>Actual</button>
        </div>
      </div>
      <CountsTable data={data} year={countYear} scope={scope} highlight={focused?.person_id} changes={changes} builtMonth={scope === 'anticipated' ? builtMonth : null} />
      <p className="muted small">
        {scope === 'anticipated' ? `Confirmed days plus approved commitments${building ? `, plus your draft. The blue number is how many of those days are in ${month}, your draft included, and above it is the rest of ${countYear}${nextYear.length ? `. ${dayList(nextYear)} ${nextYear.length === 1 ? 'counts' : 'count'} in ${countYear + 1}, so not here` : ''}` : ''}.` : `Confirmed days only${building ? ', so your draft doesn\'t show here until you save' : ''}.`} Weekend target: four people at 9, two at 8.
      </p>
    </>
  )

  return (
    <div className="stack">
      <div className="toolbar cal-toolbar">
        <div className="month-nav">
          <button className="icon-btn" aria-label="Previous month" disabled={noneBefore} onClick={() => move(-1)}>‹</button>
          <h1 className="month-title">{monthName(view.y, view.m)}</h1>
          <button className="icon-btn" aria-label="Next month" onClick={() => move(1)}>›</button>
          <span className={accepting ? 'deadline open' : 'deadline closed'}>
            {accepting ? `Requests for ${monthName(view.y, view.m).split(' ')[0]} close ${long(deadline)}` : 'Requests closed · changes are swaps'}
          </span>
          {isScheduler && !building && buildDays.length > 0 && <button className="btn primary" onClick={startBuilding}>{buildLabel}</button>}
          {!phone && printButton}
        </div>
        <div className="key">
          <span className="key-title">Key</span>
          <StatusChip status="pending">Pending</StatusChip>
          <StatusChip status="approved" type="call">Approved call</StatusChip>
          <StatusChip status="approved" type="no_call">Approved no call</StatusChip>
          <StatusChip status="approved" type="vacation">On vacation</StatusChip>
          <span className="muted">Top: on call · Middle: requests · Bottom: vacation</span>
        </div>
      </div>

      {buildMsg && !building && <p className={buildMsg.ok ? 'ok banner' : 'error lines'} role="status">{buildMsg.text}</p>}
      {building && (
        <BuildBar data={data} draft={draft} days={buildDays} waiting={waiting} monthLabel={monthName(view.y, view.m)} last={last}
          canUndo={undo.length > 0} busy={busy} error={buildMsg && !buildMsg.ok ? buildMsg.text : ''} draftState={draftState}
          openRequest={openRequest} staleBy={staleBy} counts={counts} year={countYear} changes={draftChanges} builtMonth={builtMonth}
          onUndo={() => { const u = undo.at(-1); setUndo(undo.slice(0, -1)); setDraft(u.draft); setLast(u.last ? `Undone. ${u.last}` : 'Undone.'); keep(u.draft) }}
          onStartOver={() => change({}, 'Started over.')}
          onSave={saveMonth} onStop={stopBuilding} />
      )}

      {!building && waiting.length > 0 && (phone ? (
        <WaitingFold title={`${waiting.length} ${waiting.length === 1 ? 'request' : 'requests'} to decide`} requests={waiting} data={data} openRequest={openRequest} />
      ) : (
        <section className="todo" aria-label={`Requests to decide for ${month}`}>
          <h2>{waiting.length} {waiting.length === 1 ? 'request' : 'requests'} to decide {entered ? `in ${month}` : `before ${month} can be saved`}</h2>
          <WaitingList requests={waiting} data={data} openRequest={openRequest} />
        </section>
      ))}

      <div className={'layout' + (vacation ? ' asking' : '')}>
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
              const vac = [...new Set(data.unavailable.filter((u) => u.day === d && u.reason === 'vacation').map((u) => initials(u.person_id)))].sort()
              const cls = 'day' + (out ? ' out' : '') + (open?.day === d ? ' sel' : '') + (preview.includes(d) ? ' preview' : '') + (vacDays.includes(d) ? ' vac-pick' : vacBlocks.includes(d) ? ' vac-block' : '') + (d === todayIso() ? ' today' : '')
                + (building ? (built ? ' in-build' : ' not-build') : '') + (problemDays.has(d) ? ' problem' : '')
              // Clicking a tag that opens its request (#44) opens the day at that request; anywhere else, just the day.
              const click = (e) => {
                if (picking) { toggleVacation(d); return } // a day off (#40), whatever tag is on it
                setVacation(null)
                const requestId = e.target.closest('[data-request]')?.dataset.request ?? null
                if (open?.day === d && !requestId) setOpen(null)
                else setOpen({ day: d, anchor: e.currentTarget, requestId })
              }
              return (
                <button key={d} className={cls} onClick={click} data-day={d}
                  {...(picking ? { 'aria-pressed': vacDays.includes(d) } : { 'aria-haspopup': 'dialog', 'aria-expanded': open?.day === d })}
                  aria-label={`${long(d)}${holder ? `, on call ${initials(holder)}${changed ? ' in your draft' : ''}` : ', open'}${notSent.includes(d) ? ', your vacation, not sent' : vacBlocks.includes(d) ? ', blocked by this vacation' : ''}${vac.length ? `, on vacation ${vac.join(' and ')}` : ''}`}>
                  <span className="dn"><span>{parse(d).getDate()}</span>{hol && <span className="hol"><Words full={hol.name.replace(' (observed)', '')} brief="Holiday" /></span>}</span>
                  {holder ? (
                    <span className={'who' + (changed ? ' draft' : a?.source === 'committed' ? ' committed' : '')}>
                      {initials(holder)}
                      {changed && a && <span className="was"> was {initials(a.person_id)}</span>}
                    </span>
                  ) : (built || (!building && !out)) && <span className={'open-slot' + (built ? ' to-fill' : '')}>Open</span>}
                  {building && !built && !out && <span className="built-with">with <Words full={builtWith(d)} brief={builtWith(d).slice(0, 3)} /></span>}
                  {vacBlocks.includes(d) && <span className="vac-tag">Blocked</span>}
                  {(reqs.length > 0 || notSent.includes(d)) && (
                    <span className="chips">
                      {reqs.map((r) => <RequestChip key={r.id} request={r} initials={initials(r.person_id)} opens={Boolean(opensFor(r, data))} />)}
                      {notSent.includes(d) && ( // a day picked for vacation: the pill it will have, until Send (#73)
                        <span className="not-sent">
                          <RequestChip request={{ type: 'vacation', status: 'pending' }} initials={data.me.initials} />
                          <span>not sent</span>
                        </span>
                      )}
                    </span>
                  )}
                  {vac.length > 0 && (
                    <span className="chips vac">
                      {vac.map((who) => <RequestChip key={who} request={{ type: 'vacation', status: 'approved' }} initials={who} />)}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
          {phone && <div className="print-row">{printButton}</div>}
          {building ? (
            <p className="muted small">Click any day to put someone on it. A weekend, or the Monday before or Thursday after it, fills the whole package; you can also choose just that day.{!phone && ' If the pop-up hides a day, drag it by its heading.'} Days in your draft are in blue. Approved call and holiday sign-ups are never filled over, but you can click one to give it to someone else. Click a red tag to decide that request.</p>
          ) : <p className="muted small">Click any day to request call, no call or vacation, or to take back a request.{isScheduler && ' Click a red tag to decide that request.'} A weekend call request covers Fri–Sun plus the Monday before and Thursday after, and so does a call request on that Monday or Thursday. Committed days not yet confirmed show in lighter type.</p>}
        </section>

        <aside className="side">
          {vacation && (
            <VacationCard data={data} days={vacation.days} firstNote={vacation.note} refused={vacation.refused} reload={reload}
              onSent={() => setVacation((v) => v && { ...v, sent: true })} onCancel={leaveVacation} />
          )}
          <div className="card" ref={countsCard}>
            {counts}
            <button className="link-btn strong" onClick={openCounts}>Full day-of-week breakdown →</button>
          </div>
        </aside>
      </div>

      <PrintMonth data={data} year={view.y} month={view.m} draft={building ? draft : null} buildDays={buildDays} finished={entered} />

      {open && building && !open.requestId && (
        <DayPopup anchor={open.anchor} label={long(open.day)} onClose={close} avoid={countsCard} spot={popupSpot}>
          <BuildPanel key={`${open.day} ${JSON.stringify(draft)}`} reload={reload} data={data} draft={draft} day={open.day} inMonth={inBuild.has(open.day)}
            buildingYm={ym} year={countYear} builtMonth={builtMonth} preview={setPreview}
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
      {open && !(building && !open.requestId) && (
        <DayPopup anchor={open.anchor} label={long(open.day)} onClose={close} avoid={building ? countsCard : undefined} spot={popupSpot}>
          <DayPanel key={`${open.day} ${open.requestId} ${open.swapId}`} data={data} day={open.day} reload={reload} preview={setPreview}
            onClose={() => { close(); open.anchor.focus() }} requestId={open.requestId} swapId={open.swapId} onSwapDay={(d) => openOn(d, { swapId: open.swapId })}
            onPick={(requestId) => setOpen({ ...open, requestId, swapId: null })} next={toDecide(data)[0] ?? null}
            onOpen={(id) => openRequest(id)} shown={days} onVacation={(note) => startVacation(open.day, note, open.anchor)} openHistory={openHistory} />
        </DayPopup>
      )}
    </div>
  )
}
