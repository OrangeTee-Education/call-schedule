import { useState } from 'react'
import { dayList, sentAt } from '../dates.js'
import { movedFrom, openDays, problemsIn } from '../build.js'
import WaitingList from './WaitingList.jsx'

// The bar above the calendar while a month is being built (#32): how far along it is, what still stops it being saved,
// and Undo, Start over, Save and Stop. The draft is kept for you alone until you save.
export default function BuildBar({ data, draft, days, waiting, monthLabel, last, canUndo, onUndo, onStartOver, onSave, onStop,
  draftState, busy, error, openRequest, staleBy }) {
  const [asking, setAsking] = useState(null) // 'save' or 'start over', while asking to make sure
  const ini = (id) => data.peopleById[id]?.initials ?? '?'
  const open = openDays(data, draft, days)
  const problems = problemsIn(data, draft)
  const moved = movedFrom(data, draft)
  const filled = days.length - open.length
  const ready = open.length === 0 && waiting.length === 0 && problems.length === 0
  const changes = Object.keys(draft).length

  return (
    <section className="build-bar" aria-label={`Building ${monthLabel}`}>
      <div className="build-head">
        <div>
          <h2>Building {monthLabel}</h2>
          <p className="small">Only you can see this until you save it. {draftState}</p>
        </div>
        <div className="btn-row">
          <button className="btn" disabled={busy || !canUndo} onClick={onUndo}>Undo</button>
          <button className="btn" disabled={busy || changes === 0} onClick={() => setAsking('start over')}>Start over</button>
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
      {staleBy && (
        <p className="heads-up">{ini(staleBy.saved_by)} saved {monthLabel} on {sentAt(staleBy.saved_at)}, after you started this draft. Your changes are still here, on top of what {ini(staleBy.saved_by)} saved. Check them before you save.</p>
      )}

      {waiting.length > 0 && (
        <div className="todo">
          <h3>Decide {waiting.length === 1 ? 'this request' : `these ${waiting.length} requests`} before you can save</h3>
          <WaitingList requests={waiting} data={data} openRequest={openRequest} />
        </div>
      )}
      {problems.length > 0 && (
        <div>
          <p className="error">These days in your draft can't be saved as they are. Put someone else on them:</p>
          <ul className="warn">{problems.map((p) => <li key={p.day}>{p.text}</li>)}</ul>
        </div>
      )}

      {asking === 'start over' && (
        <div className="confirm">
          <p>Start over? This takes out all {changes} {changes === 1 ? 'day' : 'days'} you've filled in. Approved call and holiday sign-ups stay.</p>
          <div className="btn-row">
            <button className="btn danger" onClick={() => { setAsking(null); onStartOver() }}>Start over</button>
            <button className="btn" onClick={() => setAsking(null)}>Keep my draft</button>
          </div>
        </div>
      )}
      {asking === 'save' && (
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
      )}
      {error && <p className="error lines" role="alert">{error}</p>}
    </section>
  )
}
