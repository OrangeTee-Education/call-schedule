// My requests (#84): one line for each request, swap, or other change that touched you. Which are still open, which are
// settled, and what each open one is waiting for. The words for what happened come from src/history.js.
//
// A line is { key, days, asked, title, status, by, steps, note, waiting, news, request, swap }:
//   days     what it's about, first day first. Both lists go by the first one
//   title    what it is: "Call request", "TC asks you to take it". For a change with no request behind it, what happened
//   asked    when it was asked for: with the same first day, whoever asked first comes first (#72)
//   status   how it stands, once it's decided or has run out of time, and for a request, `by` whom
//   steps    what happened, newest first: { id, text, at, then }. In Current, the news you haven't acknowledged, or else the
//            last thing. In History the title and status say it, and a trade says who has which day
//   note     what the scheduler wrote, or what came with an offer. On a step instead, when the step is that decision
//   waiting  what has to happen before it leaves Current: { you, text }. A line with nothing here is settled, so
//            it's in History. That's the only test, so every line is in one of the two and never in both
//   news     the entries it shows (public.my_entries), which one click on Acknowledge covers
import { todayIso } from './dates.js'
import { ADJ, endedAs, historyCards } from './history.js'
import { movesOf, stillOpen, swapDays, swapKind } from './swaps.js'
import { isWaiting } from './timeOff.js'

const upper = (s) => s[0].toUpperCase() + s.slice(1)
const TO_ACKNOWLEDGE = { you: true, text: 'Waiting for you to acknowledge it' }

// What a request's or a swap's own row says happened to it, in the form of the log: asked for, and then how it stands now.
const asked = (r) => ({ id: 'asked', table: 'requests', action: 'INSERT', key: r.id, part: r.id, at: r.created_at, by: r.person_id, new: { ...r, status: 'pending' } })
const offered = (s) => ({ id: 'asked', table: 'swaps', action: 'INSERT', key: s.id, at: s.created_at, by: s.from_person, new: { ...s, status: 'proposed' } })
function latest(r) {
  if (r.status === 'pending') return null
  const [was, by, at] = r.status === 'withdrawal_pending' ? ['approved', r.person_id, null] // the row doesn't say when
    : r.status === 'taken_back' ? ['approved', r.taken_back_by, r.taken_back_at]
      : r.status !== 'withdrawn' ? ['pending', r.decided_by, r.decided_at]
        : r.decided_at ? ['withdrawal_pending', r.decided_by, r.decided_at] : ['pending', r.person_id, null]
  return { ...asked(r), id: 'latest', action: 'UPDATE', at, by, ended: true, old: { ...r, status: was }, new: r }
}
const answer = (s) => s.status !== 'proposed' && { ...offered(s), id: 'latest', action: 'UPDATE', at: s.responded_at, by: s.status === 'cancelled' ? s.from_person : s.to_person, old: { ...s, status: 'proposed' }, new: s }

// The steps for a line. `base` is what its row says; `news` is the entries on it, newest first.
function stepsFor(key, base, news, data) {
  const words = (log) => historyCards(log, data, data.me.id)
  const step = (s, own) => ({ id: s.id, at: s.at, text: upper(own ? s.line ?? s.text : s.told ?? s.full), then: s.then && upper(s.then) })
  const about = (log) => {
    const cards = words([...base.slice(0, 1), ...log])
    const on = (c) => c.steps.filter((s) => log.some((e) => e.id === s.id))
    const own = cards.find((c) => c.key === key)
    const mine = own ? on(own) : []
    // A fix can touch a request's days without changing the request, so its words are on a card of their own.
    return mine.length ? mine.map((s) => step(s, true)) : cards.flatMap(on).filter((s) => !s.quiet).map((s) => step(s, false))
  }
  if (news.length === 0) return about(base.slice(-1)).slice(-1)
  return news.map((n) => about(n.log)).map((list) => ({ ...list[0], text: list.map((s) => s.text).join('. ') }))
}

function requestLine(r, news, data) {
  const base = [asked(r), latest(r)].filter(Boolean)
  const status = endedAs(r.status, r.days)
  const undecided = isWaiting(r)
  const steps = stepsFor(r.id, base, news, data)
  if (news.length > 0 && r.status === 'withdrawal_pending') steps.unshift(...stepsFor(r.id, base, [], data)) // asked since then
  const [note, at] = r.status === 'taken_back' ? [r.taken_back_note, r.taken_back_at] : [r.decision_note, r.decided_at]
  const theirs = steps.find((s) => s.at && Date.parse(s.at) === Date.parse(at)) // the note goes with the decision it came with
  if (note && theirs) theirs.note = note
  return {
    note: theirs ? null : note, key: `r:${r.id}`, days: r.days, asked: r.created_at, title: `${upper(ADJ[r.type])} request`, request: r, news, steps,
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
  const steps = stepsFor(`swap:${s.id}`, [offered(s), answer(s)].filter(Boolean), news, data)
  if (open) steps[0].then = kind === 'trade' ? movesOf(data, s).replace(/\.$/, '') : undefined // it still can, so nothing "would have"
  else if (kind !== 'trade' && s.status !== 'confirmed') for (const x of steps) x.then = undefined // the title says it
  return {
    key: `s:${s.id}`, days, asked: s.created_at, swap: s, note: s.note, news, steps,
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
    title: steps.map((s) => upper(s.told ?? s.full)).join('. '), steps: [{ id: n.id, at: n.at, text: '' }],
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
    .map((l) => (l.waiting.length > 0 || !(l.request || l.swap) ? l : { ...l, note: l.note ?? l.steps.find((s) => s.note)?.note, steps: l.title.startsWith('Your trade') ? [{ id: 'then', text: l.steps[0].then }] : [] }))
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
