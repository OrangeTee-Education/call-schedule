// My requests (#84): one line for each request, swap, or other change that touched you. Which are still open, which are
// settled, and what each open one is waiting for. The words for what happened come from src/history.js.
//
// A line is { key, days, asked, title, status, by, steps, waiting, news, request, swap }:
//   days     what it's about, first day first. Both lists go by the first one
//   title    what it is: "Call request", "TC asks you to take it". For a change with no request behind it, what happened
//   asked    when it was asked for: with the same first day, whoever asked first comes first (#72)
//   status   how it stands, once it's decided or has run out of time, and for a request, `by` whom
//   steps    everything that happened to it, oldest first, in Current and in History: { id, at, text, note, then }. `then` is
//            who takes what in a trade. A step with no text is when the title happened
//   waiting  what has to happen before it leaves Current: { you, text }. A line with nothing here is settled, so
//            it's in History. That's the only test, so every line is in one of the two and never in both
//   news     the entries it shows (public.my_entries), which one click on Acknowledge covers
import { todayIso } from './dates.js'
import { ADJ, endedAs, historyCards } from './history.js'
import { movesOf, stillOpen, swapDays, swapKind } from './swaps.js'
import { isWaiting } from './timeOff.js'

const upper = (s) => s[0].toUpperCase() + s.slice(1)
const TO_ACKNOWLEDGE = { you: true, text: 'Waiting for you to acknowledge it' }

// Everything done in one click has the same time and the same person in the log.
const click = (e) => `${e.at} ${e.by}`

// The lines of the log about one request. Giving back or taking back days of a vacation makes them a request of their own
// (#40), so its trail begins on the one it came from: you asked, PC approved it, and then what happened to these days.
// `parting` is the line where a newer request left this one: nothing after it is about the newer one's days.
function logOf(id, log, parting = null) {
  const own = log.filter((e) => (e.table === 'requests' ? e.part : e.request) === id && (!parting || e.id <= parting.id))
  const born = own.find((e) => e.table === 'requests' && e.action === 'INSERT')
  const left = born && born.part !== born.key && log.find((e) => e.table === 'requests' && e.action === 'UPDATE' && e.part !== id && click(e) === click(born)
    && born.new.days.every((d) => e.old.days.includes(d) && !e.new.days.includes(d)))
  const older = left ? logOf(left.part, log, left) : { rows: [], lines: [] }
  return { key: born?.key ?? id, rows: [...older.rows.filter((e) => e.table === 'requests'), ...own], lines: [...older.lines, { line: `r:${id}`, until: parting?.at }] }
}

// Every step on a line, oldest first: what the log says about it, and each time it was acknowledged. `rows` are its lines of
// the log, `key` its card on the History page, and `lines` where to look for acknowledgements.
function trailOf({ rows, key, lines }, news, data) {
  const swap = key.startsWith('swap:') // its title says which swap; on a request's line the step has to
  const clicks = new Set(rows.map(click))
  const context = data.log.filter((e) => ['month_saves', 'swaps'].includes(e.table) && clicks.has(click(e)) && !rows.includes(e)) // why a day moved
  const cards = historyCards([...rows, ...context].sort((a, b) => a.id - b.id), data, data.me.id)
  const step = (s, text) => ({ id: s.id, at: s.at, text: upper(text), note: s.note, then: swap && s.then ? upper(s.then) : undefined })
  const steps = (cards.find((c) => c.key === key)?.steps ?? []).map((s) => step(s, (swap && s.line) || s.text))
  const add = (from, ids) => { // a fix can touch a request's days without changing the request, so its words are on a card of their own
    for (const s of from.flatMap((c) => c.steps)) if (!s.quiet && (!ids || ids.has(s.id)) && !steps.some((x) => x.id === s.id)) steps.push(step(s, s.told ?? s.full))
  }
  add(cards, new Set(rows.map((e) => e.id)))
  for (const n of news) if (!steps.some((s) => s.at === n.at)) add(historyCards(n.log, data, data.me.id)) // nor does History have words for every fix
  const said = data.acknowledged.filter((a) => lines.some((l) => l.line === a.line && (!l.until || Date.parse(a.at) < Date.parse(l.until))))
    .map((a) => acknowledged(a.at, a.by === data.me.id ? 'You' : data.peopleById[a.by]?.initials ?? 'Someone no longer in the app'))
  return [...steps.sort((a, b) => a.id - b.id), ...said].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
}
const acknowledged = (at, who = 'You') => ({ id: `acknowledged ${at} ${who}`, at, text: `${who} acknowledged it` })

function requestLine(r, news, data) {
  const status = endedAs(r.status, r.days)
  const undecided = isWaiting(r)
  return {
    key: `r:${r.id}`, days: r.days, asked: r.created_at, title: `${upper(ADJ[r.type])} request`, request: r, news,
    steps: trailOf(logOf(r.id, data.log), news, data),
    status: undecided && status !== 'undecided' ? null : status, by: { approved: r.decided_by, denied: r.decided_by, taken_back: r.taken_back_by }[status],
    waiting: [undecided && status !== 'undecided' && { you: false, text: 'Waiting for a scheduler to decide' }],
  }
}

function swapLine(s, news, data) {
  const mine = s.from_person === data.me.id
  const who = data.peopleById[mine ? s.to_person : s.from_person]?.initials ?? 'Someone no longer in the app'
  const kind = swapKind(s.give_days, s.take_days)
  const open = stillOpen(s)
  const days = swapDays(s)
  const it = days.length > 1 ? 'them' : 'it'
  const steps = trailOf({ rows: data.log.filter((e) => e.table === 'swaps' && e.key === s.id), key: `swap:${s.id}`, lines: [{ line: `s:${s.id}` }] }, news, data)
  // A trade says once who takes what, on the last thing that happened to it. While it's open nothing "would have".
  const last = steps.findLast((x) => x.then)
  for (const x of steps) if (kind !== 'trade' || x !== last) x.then = undefined
  if (open && kind === 'trade' && last) last.then = movesOf(data, s).replace(/\.$/, '')
  return {
    key: `s:${s.id}`, days, asked: s.created_at, swap: s, news, steps,
    title: kind === 'trade' ? (mine || !open ? `Your trade with ${who}` : `${who} offers you a trade`)
      : `${mine ? `You asked ${who}` : `${who} ${open ? 'asks' : 'asked'} you`} ${kind === 'give' ? 'to take' : 'for'} ${it}`,
    status: open ? null : endedAs(s.status, days),
    waiting: [open && (mine ? { you: false, text: `Waiting for ${who} to answer` } : { you: true, text: 'Waiting for you to answer' })],
  }
}

// Something with no request or swap of yours behind it. `n` is its entry.
function ownLine(n, news, data) {
  const cards = historyCards(n.log.map((e) => (e.table === 'requests' ? { ...e, key: 'yours' } : e)), data, data.me.id) // one click, so one sentence
  const steps = Object.values(Object.fromEntries(cards.flatMap((c) => c.steps).filter((s) => !s.quiet).map((s) => [s.id + s.full, s])))
  return {
    key: `e:${n.id}`, days: [...new Set(steps.flatMap((s) => s.days))].sort(), asked: n.at, status: null, news, waiting: [],
    title: steps.map((s) => upper(s.told ?? s.full)).join('. '), steps: [{ id: n.id, at: n.at, text: '' }, ...(n.acknowledged ? [acknowledged(n.acknowledged)] : [])],
  }
}

// Every line, as { current, history }. `past` is the settled entries that have a line to themselves, once History asked for them.
export function myLines(data, past = []) {
  const me = data.me.id
  const requests = data.requests.filter((r) => r.person_id === me)
  const swaps = data.swaps.filter((s) => [s.from_person, s.to_person].includes(me))
  const known = new Set([...requests.map((r) => `r:${r.id}`), ...swaps.map((s) => `s:${s.id}`)])
  const news = {}
  for (const n of data.entries) if (known.has(n.line)) (news[n.line] ??= []).push(n)
  const alone = data.entries.filter((n) => !known.has(n.line))
  const lines = [
    ...requests.map((r) => requestLine(r, news[`r:${r.id}`] ?? [], data)),
    ...swaps.map((s) => swapLine(s, news[`s:${s.id}`] ?? [], data)),
    ...alone.map((n) => ownLine(n, [n], data)),
    ...past.filter((n) => !alone.some((o) => o.id === n.id)).map((n) => ownLine(n, [], data)),
  ].map((l) => ({ ...l, waiting: [...l.waiting, l.news.length > 0 && TO_ACKNOWLEDGE].filter(Boolean) }))
  const first = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  const askedFirst = (a, b) => first(a.asked, b.asked)
  return {
    current: lines.filter((l) => l.waiting.length > 0).sort((a, b) => first(a.days[0], b.days[0]) || askedFirst(a, b)), // soonest first
    history: lines.filter((l) => l.waiting.length === 0).sort((a, b) => first(b.days[0], a.days[0]) || askedFirst(a, b)), // latest first
  }
}

// The number on My requests counts clicks: one by someone is 1, however many of your lines it touched.
export const unseenChanges = (entries) => new Set(entries.filter((e) => !e.seen).map((e) => e.click)).size

// A line whose days have all passed. What's past is past: there's nothing to give back or withdraw.
export const isPast = (days) => days.at(-1) < todayIso()
