import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList } from '../dates.js'
import { stepAt } from '../history.js'
import { myLines } from '../myRequests.js'
import { swapDays, swapKind } from '../swaps.js'
import { STATUS } from './HistoryPage.jsx'
import OwnRequest from './OwnRequest.jsx'

// Everything of yours, a line each, with its days first (#84). Current is what's still open, and says who each one is
// waiting for; History is what's settled. Which is which, and what each line says, is in src/myRequests.js.

// `extra` is what a request adds to its line (OwnRequest): { notes, buttons, confirm }. `children` are a swap's buttons.
function Line({ line: l, by, isNew, busy, onAcknowledge, extra = {}, children }) {
  const id = `line-${l.key}`
  const days = dayList(l.days).split(', ') // a row for each stretch of days, and on a phone one after the other
  return (
    <li className="mine-line" aria-labelledby={`${id} ${id}-title`}>
      <b className="line-days" id={id}>{days.map((d, i) => <span key={d}>{d}{i < days.length - 1 && <span className="comma">, </span>}</span>)}</b>
      <div className="line-body">
        <div className="line-head">
          {isNew && <span className="status new">New</span>}
          <span id={`${id}-title`}>{l.title}</span>
          {l.status && <span className={`status ${l.status} ${l.request?.type ?? ''}`}>{STATUS[l.status]}{by && ` by ${by}`}</span>}
        </div>
        <ol className="line-steps">
          {l.steps.map((s) => (
            <li key={s.id}>
              {s.text && <span>{s.text}<span className="comma">, </span></span>}<time dateTime={s.at}>{stepAt(s.at)}</time>
              {(s.then || s.note) && <>{' '}<span className="more">{s.then && `${s.then}.`}{s.then && s.note && ' '}{s.note && `“${s.note}”`}</span></>}
            </li>
          ))}
        </ol>
        {extra.notes}
        {l.waiting.map((w) => <span key={w.text} className={`status waiting-for ${w.you ? 'you' : 'them'}`}>{w.text}</span>)}
        <div className="btn-row">
          {l.news.length > 0 && <button className="btn" disabled={busy} aria-describedby={`${id} ${id}-title`} onClick={onAcknowledge}>Acknowledge</button>}
          {extra.buttons}
          {children}
        </div>
        {extra.confirm}
      </div>
    </li>
  )
}

// The entries that were new during this visit. Opening the page marks what's on it as seen, and leaving it marks what came in
// meanwhile, so a page left open hides nothing from someone's phone. "New" stays until the visit is over.
function useVisit(entries, markSeen) {
  const fresh = entries.filter((e) => !e.seen).map((e) => e.id)
  const [isNew, setIsNew] = useState(() => new Set(fresh))
  if (fresh.some((id) => !isNew.has(id))) setIsNew(new Set([...isNew, ...fresh]))
  const unseen = useRef(fresh)
  useEffect(() => { unseen.current = entries.filter((e) => !e.seen).map((e) => e.id) }, [entries])
  useEffect(() => {
    const mark = () => markSeen(unseen.current)
    mark()
    return mark
  }, [markSeen])
  return isNew
}

export default function MyRequests({ data, reload, openSwap, openHistory, markSeen }) {
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false) // History, which starts closed
  const [past, setPast] = useState(null)
  const [pastErr, setPastErr] = useState('')
  const isNew = useVisit(data.entries, markSeen)
  const { current, history } = useMemo(() => myLines(data, past ?? []), [data, past])
  const heading = useRef(null)

  // Asked for when History is opened, and again whenever the rest of the app loads.
  const loadPast = useCallback(() => rpc('my_entries', { p_past: true }).then((list) => { setPast(list); setPastErr('') }, (e) => setPastErr(e.message)), [])
  useEffect(() => { if (open) loadPast() }, [open, data, loadPast])

  const run = async (fn) => {
    setErr('')
    setBusy(true)
    try { await fn() } catch (e) { setErr(e.message) }
    if (open) await loadPast() // first, so a line that's settled now is never missing from both
    await reload() // after a refusal too, so the page shows whatever caused it
    setBusy(false)
  }
  const acknowledge = async (l) => {
    await run(() => rpc('acknowledge_entries', { p_ids: l.news.map((n) => n.id) }))
    heading.current?.focus({ preventScroll: true }) // the button is gone, so the keyboard goes on from the top of the list
  }

  const show = (l) => {
    const same = { line: l, by: data.peopleById[l.by]?.initials, isNew: l.news.some((n) => isNew.has(n.id)), busy, onAcknowledge: () => acknowledge(l) }
    if (l.request) return <OwnRequest key={l.key} request={l.request} data={data} run={run} busy={busy}>{(extra) => <Line {...same} extra={extra} />}</OwnRequest>
    if (!l.swap) return <Line key={l.key} {...same} />
    const s = l.swap
    const mine = s.from_person === data.me.id
    const who = data.peopleById[mine ? s.to_person : s.from_person]?.initials
    return (
      <Line key={l.key} {...same}>
        {/* Confirming and declining happen there (#75), next to its warnings: see SwapOffer.jsx. */}
        {l.waiting.length > 0 && <button className="btn" onClick={() => openSwap(s.id)}
          aria-label={`Show ${swapKind(s.give_days, s.take_days) === 'trade' ? 'trade' : 'swap'} with ${who} ${dayList(swapDays(s))} on the calendar`}>Show on calendar</button>}
        {mine && !l.status && <button className="btn" disabled={busy} onClick={() => run(() => rpc('cancel_swap', { p_id: s.id }))}>Cancel</button>}
      </Line>
    )
  }

  return (
    <div className="stack narrow mine-page">
      <h1 className="month-title">My requests</h1>
      {err && <p className="error" role="alert">{err}</p>}

      <h2 id="mine-current" tabIndex={-1} ref={heading}>Current</h2>
      <section className="card" aria-labelledby="mine-current">
        {current.length === 0 ? <p>Nothing is open right now.</p> : <ul className="mine-lines">{current.map(show)}</ul>}
      </section>

      <section className="card" aria-label="History">
        <h2><button className="mine-fold" aria-expanded={open} onClick={() => setOpen(!open)}><span aria-hidden="true">{open ? '▼' : '▶'}</span>History</button></h2>
        {open && (
          <>
            {pastErr && <p className="error" role="alert">Couldn't load all of it: {pastErr}</p>}
            {!past && !pastErr ? <p className="muted">Loading…</p>
              : history.length === 0 ? <p>Nothing is settled yet.</p> : <ul className="mine-lines">{history.map(show)}</ul>}
            <button className="link-btn" onClick={openHistory}>See every step on the History page</button>
          </>
        )}
      </section>
    </div>
  )
}
