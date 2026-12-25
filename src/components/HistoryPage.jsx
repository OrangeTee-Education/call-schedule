import { useEffect, useMemo, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { dayList, monthName, pad, todayIso } from '../dates.js'
import { KINDS, byPerson, cardsFor, cardsIn, endedAs, historyCards, stepAt } from '../history.js'
import { STATUS_TEXT } from './Chip.jsx'
import { usePhone } from '../phone.js'

const AT_ONCE = 50 // cards on the page before "Show more", when it's showing every month
export const STATUS = { ...STATUS_TEXT, removed: 'Removed', proposed: 'Waiting', unanswered: 'Never answered', undecided: 'Never decided', confirmed: 'Confirmed', declined: 'Declined', cancelled: 'Cancelled' }

// What the log says about a month ('2027-04'), or about everything (null), as cards (src/history.js). Asked again whenever
// the rest of the app loads, so it keeps up with it. `cards` stays null until the first answer.
export function useHistory(month, data) {
  const [got, setGot] = useState(null) // { month, entries } or { month, error }
  useEffect(() => {
    let current = true
    rpc('history', month ? { p_month: `${month}-01` } : {}).then((entries) => current && setGot({ month, entries }), (e) => current && setGot({ month, error: e.message }))
    return () => { current = false }
  }, [month, data])
  const mine = got?.month === month ? got : null
  const cards = useMemo(() => (mine?.entries ? historyCards(mine.entries, data) : null), [mine, data])
  return { cards, error: mine?.error }
}

const shift = (month, k) => {
  const d = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + k, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}
const nameOf = (month) => monthName(Number(month.slice(0, 4)), Number(month.slice(5)) - 1)

// One request, from being asked for to how it ended, or something else that happened, like a saved month.
function Card({ card: c, data, month, onShow }) {
  const inMonth = (people) => Object.fromEntries(Object.entries(people).filter(([d]) => !month || d.startsWith(month)))
  const days = c.kind === 'schedule' && !c.key.startsWith('fix:') ? '' : dayList(c.days) // a whole month's days would only be in the way
  const status = c.status && endedAs(c.status, c.days) // "Never answered", if it ran out of time (#84)
  return (
    <article className="card story" aria-labelledby={`h ${c.key}`}>
      <div className="story-head">
        <div>
          <h2 id={`h ${c.key}`} tabIndex={-1}>{c.title}</h2>
          {days && <p>{days}</p>}
        </div>
        {status && <span className={`status ${status} ${c.kind}`}>{STATUS[status] ?? status}</span>}
      </div>
      <ol className="steps">
        {c.steps.map((s) => (
          <li key={s.id}>
            <time dateTime={s.at}>{stepAt(s.at)}</time>
            <div>{s.text}{s.note && <span className="muted"> · “{s.note}”</span>}
              {s.people && Object.keys(inMonth(s.people)).length > 0 && (
                <details>
                  <summary>Show the days</summary>
                  <ul className="plain">{byPerson(inMonth(s.people), data).map((p) => <li key={p.who}><b>{p.who}</b> {p.days}</li>)}</ul>
                </details>
              )}
            </div>
          </li>
        ))}
      </ol>
      {c.others.map((o) => (
        <p key={o.key} className="heads-up">{o.text} <button className="link-btn" onClick={() => onShow(o)}>Show {o.who}'s request</button></p>
      ))}
    </article>
  )
}

// What happened to each request, start to finish, in the order people asked (#8). It shows one month: the days asked for,
// not when it happened. `month` is the one to open on ('2027-04'). The database decides who may see what (public.history).
export default function HistoryPage({ data, month: opensOn, isScheduler }) {
  const phone = usePhone()
  const [month, setMonth] = useState(opensOn) // null shows every month
  const [person, setPerson] = useState('')
  const [kind, setKind] = useState('')
  const [most, setMost] = useState(AT_ONCE)
  const [target, setTarget] = useState(null) // a card to go to, once it's on the page
  const last = useRef(opensOn) // the month to come back to from All months
  const { cards, error } = useHistory(month, data)
  useEffect(() => { if (month) last.current = month }, [month])
  useEffect(() => setMost(AT_ONCE), [month, person, kind])

  const shown = cards && cardsFor(month ? cardsIn(cards, month) : cards, { person, kind })
  const go = (key) => {
    const el = document.getElementById(`h ${key}`)
    el?.scrollIntoView({ block: 'center' })
    el?.focus({ preventScroll: true })
    return Boolean(el)
  }
  // Another request: it may be hidden by a filter, or be in another month, so clear those first.
  const show = (o) => {
    if (go(o.key)) return
    setPerson(''); setKind(''); setMost(Infinity)
    if (month && !o.day.startsWith(month)) setMonth(o.day.slice(0, 7))
    setTarget(o.key)
  }
  useEffect(() => { if (target && go(target)) setTarget(null) })

  const people = data.people.filter((p) => p.id !== data.me.id)
  const kinds = KINDS.filter(([k]) => k !== 'account' || isScheduler)
  const who = person === data.me.id ? 'you' : data.peopleById[person]?.initials
  return (
    <div className="stack history">
      <div className="toolbar">
        <h1 className="month-title">History</h1>
        <div className="month-nav" role="group" aria-label="Month">
          <button className="icon-btn" aria-label="Previous month" disabled={!month} onClick={() => setMonth(shift(month, -1))}>‹</button>
          <b className="history-month" aria-live="polite">{month ? nameOf(month) : 'All months'}</b>
          <button className="icon-btn" aria-label="Next month" disabled={!month} onClick={() => setMonth(shift(month, 1))}>›</button>
        </div>
      </div>
      <p className="muted small">What happened to each request{month ? ` for ${nameOf(month).split(' ')[0]}` : ''}, in the order people asked.</p>
      <div className="history-pick">
        {phone ? (
          <select aria-label="Person" value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">Everyone</option>
            <option value={data.me.id}>Mine</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.initials}</option>)}
          </select>
        ) : (
          <div className="btn-row" role="group" aria-label="Person">
            {[['', 'Everyone'], [data.me.id, 'Mine'], ...people.map((p) => [p.id, p.initials])].map(([id, label]) => (
              <button key={id} className={person === id ? 'btn primary' : 'btn'} aria-pressed={person === id} onClick={() => setPerson(id)}>{label}</button>
            ))}
          </div>
        )}
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          {kinds.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <button className="link-btn" onClick={() => setMonth(month ? null : last.current ?? todayIso().slice(0, 7))}>{month ? 'Show all months' : `Back to ${nameOf(last.current)}`}</button>
      </div>
      {error && <p className="error" role="alert">Couldn't load the history: {error}</p>}
      {!cards && !error && <p className="muted">Loading…</p>}
      {shown?.length === 0 && <p className="muted" role="status">Nothing{who ? ` from ${who}` : ''}{kind ? ' of this kind' : ''}{month ? ` for ${nameOf(month)}` : ''} yet.</p>}
      {shown?.slice(0, month ? undefined : most).map((c) => <Card key={c.key} card={c} data={data} month={month} onShow={show} />)}
      {!month && shown?.length > most && <button className="btn" onClick={() => setMost(most + AT_ONCE)}>Show {Math.min(AT_ONCE, shown.length - most)} more</button>}
    </div>
  )
}
