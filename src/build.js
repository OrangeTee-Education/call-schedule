// Building a month on the calendar (#32). A draft is { 'YYYY-MM-DD': personId }: only the days the scheduler changed.
// Everything here works out what the calendar shows while a month is being built. public.save_month in the database
// checks it all again when the month is saved, and is what actually enforces the rules.
import { addDays, blockFriday, blockedWeekendDays, dayCredit, dayList, packageDays, packageFriday, scheduleMonth, short, todayIso } from './dates.js'
import { postCallClashes, postCallWhy } from './postCall.js'
import { daysOff, daysOffText, isWaiting } from './timeOff.js'

// Every day built with month `ym` ('YYYY-MM'): days whose weekend package's Friday is in that month, or plain days in
// it. February 2027 is Feb 1–28 plus Thu Mar 4, without Thu Feb 4. Mirrors public.month_days.
export function monthDays(ym, data) {
  const first = `${ym}-01`
  const firstYear = Math.min(...Object.keys(data.settings).map(Number).filter(Boolean), 9999)
  const out = []
  for (let d = addDays(first, -7); d <= addDays(addDays(first, 31), 7); d = addDays(d, 1)) {
    if (scheduleMonth(d, data.holidays) === ym && Number(d.slice(0, 4)) >= firstYear) out.push(d)
  }
  return out
}

// Who has the day with the draft applied, or null.
export const holderOf = (data, draft, d) => draft[d] ?? data.assignments[d]?.person_id ?? null

// What kind of day it is, before the draft:
//   fixed    has passed with someone on it, or came from a swap: it stays as it is (#41, and a swap is an agreement)
//   promised an approved call or a holiday sign-up: never filled over, but can be given to someone else on purpose
//   saved    confirmed on an earlier save: the scheduler can change it while it's still to come
//   open     nobody on it yet
export function kindOf(data, d) {
  const a = data.assignments[d]
  if (!a) return 'open'
  if (d < todayIso() || a.swap_id) return 'fixed'
  if (a.request_id || a.source === 'committed') return 'promised'
  return 'saved'
}

// Where a day on the schedule came from, in words: "approved call request", "holiday sign-up", "swap"…
export function originOf(data, d) {
  const a = data.assignments[d]
  if (!a) return ''
  if (a.swap_id) return 'from a swap'
  if (a.request_id) return 'approved call request'
  if (a.source === 'committed') return 'holiday sign-up'
  return d < todayIso() ? 'confirmed' : 'saved schedule'
}

// The choices when `day` is clicked. `whole` is the package the day goes with, or null for a day on its own, or for a
// Monday or Thursday whose weekend someone else has (it's left over from their weekend, as for a request).
export function choicesFor(data, draft, day) {
  const pkg = packageDays(day, data.holidays)
  if (pkg.length === 1) return { whole: null, pkg }
  const prev = holderOf(data, draft, day)
  const friday = packageFriday(day, data.holidays)
  if (!blockFriday(day, data.holidays)) {
    const weekend = [friday, addDays(friday, 1), addDays(friday, 2)].map((d) => holderOf(data, draft, d))
    if (weekend.some((p) => p && p !== prev)) return { whole: null, pkg }
  }
  return { whole: pkg, pkg }
}

// The days a click fills: the clicked day, and the package's days that are open or still with whoever had the clicked
// day (so clicking a weekend again moves it all). Days someone else has stay theirs, approved ones too, unless the
// clicked day itself is the approved one being moved. Returns { fill, kept: [{ day, who, why }] }.
export function fillFor(data, draft, day, scope) {
  const { whole } = choicesFor(data, draft, day)
  if (scope === 'day' || !whole) return { fill: [day], kept: [] }
  const prev = holderOf(data, draft, day)
  const movingPromise = kindOf(data, day) === 'promised'
  const fill = []
  const kept = []
  for (const d of whole) {
    const holder = holderOf(data, draft, d)
    const kind = kindOf(data, d)
    const ok = d === day || (kind !== 'fixed' && (holder === null
      || (prev !== null && holder === prev && (kind !== 'promised' || movingPromise || draft[d] !== undefined))))
    if (ok) fill.push(d)
    else if (holder) kept.push({ day: d, who: holder, why: draft[d] ? 'in your draft' : originOf(data, d) })
    else kept.push({ day: d, who: null, why: 'has passed' })
  }
  return { fill, kept }
}

// The draft after putting `personId` on `days` (null: take the draft's change off them). A day that ends up as it already is on the schedule drops out.
export function place(data, draft, days, personId) {
  const next = { ...draft }
  for (const d of days) {
    if (!personId || data.assignments[d]?.person_id === personId) delete next[d]
    else next[d] = personId
  }
  return next
}

// Can this person be put on these days? '' if so, or why not: "on vacation Thu Mar 4", "post-call: on call Tue Mar 9" (#62).
// Post-call counts the draft and the months on either side.
export function whyNot(data, draft, personId, days) {
  const now = (d) => holderOf(data, draft, d) === personId
  const clashes = postCallClashes(data, (d) => days.includes(d) || now(d), days.filter((d) => !now(d)))
  return [daysOffText(data, personId, days), postCallWhy(clashes, days)].filter(Boolean).join('; ')
}

// Why the draft's change to this day can't be taken back: whoever has it on the schedule would be post-call, because of
// other days the draft gives them (#60, #62). '' if it can.
export function whyNotBack(data, draft, day) {
  const who = data.assignments[day]?.person_id
  if (!who) return ''
  return postCallWhy(postCallClashes(data, (d) => d === day || holderOf(data, draft, d) === who, [day])
    .filter((c) => [c.call, ...c.days].some((d) => d !== day && draft[d] === who)))
}

// Each draft day that can't be saved as it is, with why: the day passed or was swapped since, or the person is off or
// post-call now.
export function problemsIn(data, draft) {
  const out = []
  for (const [d, p] of Object.entries(draft).sort()) {
    const who = data.peopleById[p]?.initials ?? '?'
    if (!data.peopleById[p]) out.push({ day: d, text: `${short(d)}: that person isn't on the schedule any more` })
    else if (kindOf(data, d) === 'fixed') {
      const a = data.assignments[d]
      out.push({ day: d, text: `${short(d)}: ${data.peopleById[a.person_id]?.initials} has it ${a.swap_id ? 'from a swap' : 'and it has passed'}, so it can't go to ${who}` })
    } else if (daysOff(data, p, [d]).length) out.push({ day: d, text: `${short(d)}: ${who} is ${daysOffText(data, p, [d])}` })
    else {
      const clashes = postCallClashes(data, (x) => holderOf(data, draft, x) === p, [d])
      if (clashes.length) out.push({ day: d, text: `${short(d)}: ${who} is ${postCallWhy(clashes)}` })
    }
  }
  return out
}

// Drop draft days that the schedule already matches (someone approved or saved the same thing in the meantime).
export function tidy(data, draft) {
  const next = {}
  for (const [d, p] of Object.entries(draft)) if (data.assignments[d]?.person_id !== p) next[d] = p
  return next
}

// Days of the month nobody is on yet, with the draft.
export const openDays = (data, draft, days) => days.filter((d) => !holderOf(data, draft, d))

// Waiting requests that stop the month being saved: any that touch its days (a vacation, the weekends it would block).
// Mirrors the check in public.save_month.
export function waitingOn(data, days) {
  const set = new Set(days)
  const touches = (r) => [...r.days, ...(r.type === 'vacation' ? blockedWeekendDays(r.days) : [])].some((d) => set.has(d))
  return data.requests.filter((r) => isWaiting(r) && touches(r)).sort((a, b) => a.days[0].localeCompare(b.days[0]))
}

// What the draft does to each person's counts for `year`: { personId: { weekdays, weekend_blocks, holidays, total } }.
// The person who had a day loses its credit, and the person it goes to gains it.
export function countChanges(data, draft, year) {
  const out = {}
  const add = (p, d, sign) => {
    if (!p) return
    const c = dayCredit(d, data.holidays)
    const t = (out[p] ??= { weekdays: 0, weekend_blocks: 0, holidays: 0, total: 0 })
    for (const k of Object.keys(t)) t[k] += sign * c[k]
  }
  for (const [d, p] of Object.entries(draft)) {
    if (Number(d.slice(0, 4)) !== year) continue
    add(p, d, 1)
    add(data.assignments[d]?.person_id, d, -1)
  }
  return out
}

// What each person has in the month being built (#74), assigned days and the draft together, in the same columns:
// { personId: { weekdays, weekend_blocks, holidays, total } }. `days` is monthDays(): the days "20 of 28 filled" counts.
export function monthCounts(data, draft, days) {
  const out = {}
  for (const d of days) {
    const p = holderOf(data, draft, d)
    if (!p) continue
    const c = dayCredit(d, data.holidays)
    const t = (out[p] ??= { weekdays: 0, weekend_blocks: 0, holidays: 0, total: 0 })
    for (const k of Object.keys(t)) t[k] += c[k]
  }
  return out
}

// The days the draft takes from someone who had them, grouped by person: [{ who, days: [{ day, to, origin }] }].
// Saving emails each of them.
export function movedFrom(data, draft) {
  const by = {}
  for (const [d, p] of Object.entries(draft).sort()) {
    const a = data.assignments[d]
    if (a && a.person_id !== p) (by[a.person_id] ??= []).push({ day: d, to: p, origin: originOf(data, d) })
  }
  return Object.entries(by).map(([who, days]) => ({ who, days }))
}

// "JG: Fri Feb 26 – Sun Feb 28, Mon Feb 22, Thu Mar 4" for the line that says what a click did.
export const placedText = (data, personId, days) => `${data.peopleById[personId]?.initials ?? 'Open'}: ${dayList(days)}`
