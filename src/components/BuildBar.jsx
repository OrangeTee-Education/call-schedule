import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { dayList, sentAt } from '../dates.js'
import { movedFrom, openDays, problemsIn } from '../build.js'
import WaitingList, { WaitingFold } from './WaitingList.jsx'
import { CountsStrip } from './CountsTable.jsx'
import { usePhone } from '../phone.js'

// The bar above the calendar while a month is being built (#32): how far along it is, what still stops it being saved,
// and Undo, Start over, Save and Stop. The draft is kept for you alone until you save.
// On a phone (#11) only what still stops the month being saved stays above the calendar. The rest is in a bar that stays
// at the bottom of the screen (PhoneBar). `counts` is the counts table with its switch, and `year`, `changes` and
// `builtMonth` are for the short counts in that bar.
export default function BuildBar({ data, draft, days, waiting, monthLabel, last, canUndo, onUndo, onStartOver, onSave, onStop,
  draftState, busy, error, openRequest, staleBy, counts, year, changes: countsMoved, builtMonth }) {
  const phone = usePhone()
  const [asking, setAsking] = useState(null) // 'save' or 'start over', while asking to make sure. On a phone, also what else is open in its bar
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const open = openDays(data, draft, days)
  const problems = problemsIn(data, draft)
  const moved = movedFrom(data, draft)
  const filled = days.length - open.length
  const ready = open.length === 0 && waiting.length === 0 && problems.length === 0
  const changes = Object.keys(draft).length

  const stale = staleBy && (
    <p className="heads-up">{ini(staleBy.saved_by)} saved {monthLabel} on {sentAt(staleBy.saved_at)}, after you started this draft. Your changes are still here, on top of what {ini(staleBy.saved_by)} saved. Check them before you save.</p>
  )
  const decideFirst = `Decide ${waiting.length === 1 ? 'this request' : `these ${waiting.length} requests`} before you can save`
  const cantSave = problems.length > 0 && (
    <div>
      <p className="error">These days in your draft can't be saved as they are. Put someone else on them:</p>
      <ul className="warn">{problems.map((p) => <li key={p.day}>{p.text}</li>)}</ul>
    </div>
  )
  const sureStartOver = (
    <div className="confirm">
      <p>Start over? This takes out all {changes} {changes === 1 ? 'day' : 'days'} you've filled in. Approved call and holiday sign-ups stay.</p>
      <div className="btn-row">
        <button className="btn danger" onClick={() => { setAsking(null); onStartOver() }}>Start over</button>
        <button className="btn" onClick={() => setAsking(null)}>Keep my draft</button>
      </div>
    </div>
  )
  const sureSave = (
    <div className="confirm overrule">
      <p><b>Save {monthLabel}?</b> Every day becomes confirmed, and everyone sees it.</p>
      {moved.length > 0 && (
        <>
          <p>These days go from someone who had them to someone else. Each of them gets an email saying so, and so does whoever approved the request:</p>
          <ul className="warn">
            {moved.map(({ who, days: list }) => (
              <li key={who}><b>{ini(who)}</b> loses {list.map((x) => `${dayList([x.day])} to ${ini(x.to)} (${x.origin})`).join('; ')}</li>
            ))}
          </ul>
        </>
      )}
      <div className="btn-row">
        <button className="btn primary" disabled={busy} onClick={() => { setAsking(null); onSave() }}>Save and show everyone</button>
        <button className="btn" onClick={() => setAsking(null)}>Not yet</button>
      </div>
    </div>
  )
  const canStartOver = !busy && changes > 0

  if (phone) {
    const panels = {
      counts: <div className="bar-counts">{counts}</div>,
      open: (
        <>
          <p>{open.length > 0 ? <>Still open: {dayList(open)}</> : ready ? 'Every day is filled. Ready to save.' : 'Every day is filled.'}</p>
          {last && <p className="small last-pick">{last}</p>}
        </>
      ),
      more: (
        <div className="btn-row">
          <button className="btn" disabled={!canStartOver} onClick={() => setAsking('start over')}>Start over</button>
          <button className="btn" disabled={busy} onClick={onStop}>Stop building</button>
        </div>
      ),
      'start over': sureStartOver,
      save: sureSave,
      error: error && <p className="error lines" role="alert">{error}</p>,
    }
    return (
      <section className="build-bar" aria-label={`Building ${monthLabel}`}>
        <p className="small"><b>Building {monthLabel}.</b> Only you can see this until you save it.</p>
        {stale}
        {waiting.length > 0 && <WaitingFold title={waiting.length === 1 ? decideFirst : `Decide ${waiting.length} requests before you can save`} requests={waiting} data={data} openRequest={openRequest} />}
        {cantSave}
        <PhoneBar panel={panels[asking]} setAsking={setAsking} error={error} draftState={draftState}>
          <CountsStrip data={data} year={year} changes={countsMoved} builtMonth={builtMonth} open={asking === 'counts'} onClick={() => setAsking(asking === 'counts' ? null : 'counts')} />
          <div className="bar-row">
            <button className="btn progress" aria-expanded={asking === 'open'} onClick={() => setAsking(asking === 'open' ? null : 'open')}>
              <span role="status">{filled} of {days.length} filled</span></button>
            <button className="btn" aria-expanded={asking === 'more'} onClick={() => setAsking(asking === 'more' ? null : 'more')}>More</button>
            <button className="btn" disabled={busy || !canUndo} onClick={onUndo}>Undo</button>
            <button className="btn primary" disabled={busy || !ready} onClick={() => setAsking('save')}>Save<span className="sr"> {monthLabel.split(' ')[0]}</span></button>
          </div>
        </PhoneBar>
      </section>
    )
  }

  return (
    <section className="build-bar" aria-label={`Building ${monthLabel}`}>
      <div className="build-head">
        <div>
          <h2>Building {monthLabel}</h2>
          <p className="small">Only you can see this until you save it. {draftState}</p>
        </div>
        <div className="btn-row">
          <button className="btn" disabled={busy || !canUndo} onClick={onUndo}>Undo</button>
          <button className="btn" disabled={!canStartOver} onClick={() => setAsking('start over')}>Start over</button>
          <button className="btn primary" disabled={busy || !ready} onClick={() => setAsking('save')}>Save {monthLabel.split(' ')[0]}</button>
          <button className="btn" disabled={busy} onClick={onStop}>Stop building</button>
        </div>
      </div>

      <p className="progress" role="status">
        <b>{filled} of {days.length} days filled</b>
        {open.length > 0 && <> · still open: {dayList(open)}</>}
        {open.length === 0 && waiting.length === 0 && problems.length === 0 && <> · ready to save</>}
      </p>
      {last && <p className="small last-pick">{last}</p>}
      {stale}

      {waiting.length > 0 && (
        <div className="todo">
          <h3>{decideFirst}</h3>
          <WaitingList requests={waiting} data={data} openRequest={openRequest} />
        </div>
      )}
      {cantSave}

      {asking === 'start over' && sureStartOver}
      {asking === 'save' && sureSave}
      {error && <p className="error lines" role="alert">{error}</p>}
    </section>
  )
}

// The bar that stays at the bottom of a phone while a month is being built (#11). `panel` is what's open above its
// buttons: the full counts, the days still open, More, an "are you sure", or why the month couldn't be saved.
function PhoneBar({ panel, setAsking, error, draftState, children }) {
  const bar = useRef(null)
  const buttons = useRef(null)

  // Leave room to scroll the last week clear of the bar. Not the body's padding, which the day's sheet sets and clears.
  useLayoutEffect(() => {
    const page = document.documentElement
    const room = () => page.style.setProperty('--build-bar', `${buttons.current.offsetHeight}px`)
    const sizes = new ResizeObserver(room) // also runs once as soon as it starts watching
    sizes.observe(buttons.current)
    return () => { sizes.disconnect(); page.style.removeProperty('--build-bar') }
  }, [])

  // Save is at the bottom of the screen, so why it was refused shows there too.
  useEffect(() => { if (error) setAsking('error') }, [error, setAsking])

  // What's open closes with Esc or a tap anywhere else, which leaves the draft as it is.
  useEffect(() => {
    if (!panel) return
    const onClick = (e) => { if (!e.composedPath().includes(bar.current)) setAsking(null) }
    const onKey = (e) => { if (e.key === 'Escape') setAsking(null) }
    document.addEventListener('click', onClick)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('click', onClick); document.removeEventListener('keydown', onKey) }
  }, [Boolean(panel), setAsking]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="phone-bar" ref={bar}>
      {panel && <div className="bar-panel">{panel}</div>}
      <div className="bar-buttons" ref={buttons}>
        {draftState.startsWith("Couldn't") && <p className="error small" role="alert">{draftState}</p>}
        {children}
      </div>
    </div>
  )
}
