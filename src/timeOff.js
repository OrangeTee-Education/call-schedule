// Who is off, and which requests still need a decision. These mirror the checks in the database
// (supabase/migrations/), which are what actually enforce the rules. Here they only let the app say so before
// someone presses the button.
import { addDays, blockedWeekendDays, dayList, dow, todayIso } from './dates.js'

const WHY = { vacation: 'on vacation', no_call: 'approved for no call', blackout: 'off for the weekend around a vacation' }
const ORDER = ['vacation', 'no_call', 'blackout']

// The days in `days` this person is off.
export const daysOff = (data, personId, days) =>
  days.filter((d) => data.unavailable.some((u) => u.person_id === personId && u.day === d))

// "on vacation Wed Apr 14; approved for no call Sat Apr 24", or '' if they aren't off at all.
export function daysOffText(data, personId, days) {
  const byWhy = {}
  for (const d of days) {
    const reasons = data.unavailable.filter((u) => u.person_id === personId && u.day === d).map((u) => u.reason)
    const why = ORDER.find((r) => reasons.includes(r))
    if (why) (byWhy[why] ??= []).push(d)
  }
  return Object.entries(byWhy).sort((a, b) => a[1][0].localeCompare(b[1][0]))
    .map(([why, list]) => `${WHY[why]} ${dayList(list)}`).join('; ')
}

export const isWaiting = (r) => ['pending', 'withdrawal_pending'].includes(r.status)

// The days a request is about. A vacation also takes in the weekends it would block.
const touches = (r) => (r.type === 'vacation' ? [...r.days, ...blockedWeekendDays(r.days)] : r.days)

// Whoever asked first comes first (#72): the pills on a day, the day's pop-up, and "JG's request came before SC's".
export const firstAsked = (a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0)

// For a list of requests to decide: by their first day, then whoever asked first.
export const firstDayFirst = (a, b) => a.days[0].localeCompare(b.days[0]) || firstAsked(a, b)

export const waitingFrom = (data, from) =>
  data.requests.filter((r) => isWaiting(r) && touches(r).some((d) => d >= from)).sort(firstDayFirst)

// `month` is 'YYYY-MM'
export const waitingInMonth = (data, month) =>
  data.requests.filter((r) => isWaiting(r) && touches(r).some((d) => d.startsWith(month))).sort(firstDayFirst)

// Waiting requests that stop these schedule rows ({ day, initials }) from being saved.
export function waitingOnRows(data, rows) {
  const entered = new Set(rows.map((r) => r.day))
  return data.requests.filter((r) => isWaiting(r) && touches(r).some((d) => entered.has(d))).sort(firstDayFirst)
}

// The days in `days` this person is on call.
export const daysOnCall = (data, personId, days) => days.filter((d) => data.assignments[d]?.person_id === personId)

// The Monday before a weekend in `days`, if someone else is already on call then. They keep it, and this person
// gets the rest of the package. Null if there isn't one.
export const takenMonday = (data, personId, days) => days.find((d) =>
  dow(d) === 1 && days.includes(addDays(d, 4)) && data.assignments[d] && data.assignments[d].person_id !== personId) ?? null

// What taking an approved request back does to each of its days. Mirrors public.release_request in the database.
//   opens: released · passed: already over · finished: on a finished schedule · had: theirs before this request
//   swapped: someone else has it now
export function takingBack(data, r) {
  const out = { opens: [], passed: [], finished: [], had: [], swapped: [] }
  for (const d of r.days) {
    const a = data.assignments[d]
    if (r.type !== 'call') {
      if (data.unavailable.some((u) => u.request_id === r.id && u.day === d)) out[d < todayIso() ? 'passed' : 'opens'].push(d)
    } else if (a?.person_id === r.person_id) {
      out[a.request_id !== r.id ? 'had' : a.source === 'confirmed' ? 'finished' : d < todayIso() ? 'passed' : 'opens'].push(d)
    } else if (a?.request_id === r.id) out.swapped.push(d)
  }
  return out
}

// Days of an approved request that aren't theirs any more: a call that someone else has now, or time off they gave up
// by taking a call in a swap. The request stays on record with all its days, so this is what keeps its tag off them.
export function daysGivenUp(data, r) {
  if (!['approved', 'withdrawal_pending'].includes(r.status)) return []
  const theirs = r.type === 'call' ? (d) => data.assignments[d]?.person_id === r.person_id
    : (d) => data.unavailable.some((u) => u.request_id === r.id && u.day === d)
  return r.days.filter((d) => !theirs(d))
}

// The days of a request that are still the person's: all of them while it waits; once approved, the ones they haven't
// given up. One request per person per day counts only these. Mirrors public.live_days in the database.
export function liveDays(data, r) {
  if (r.status === 'pending') return r.days
  if (!['approved', 'withdrawal_pending'].includes(r.status)) return []
  const gone = daysGivenUp(data, r)
  return r.days.filter((d) => !gone.includes(d))
}

// Days in `days` this person already has another request for (one per day, whatever kind). A vacation can overlap
// another vacation, because that's how one is extended, and a call they asked to withdraw (#40). Mirrors public.request_clash.
export const requestClash = (data, personId, type, days) => days.filter((d) => data.activeRequests.some((r) =>
  r.person_id === personId && !(type === 'vacation' && (r.type === 'vacation' || (r.type === 'call' && r.status === 'withdrawal_pending')))
  && liveDays(data, r).includes(d)))

// This person's vacation days, from all their approved requests together.
export const vacationDays = (data, personId) =>
  [...new Set(data.unavailable.filter((u) => u.person_id === personId && u.reason === 'vacation').map((u) => u.day))]

// Weekend days that adding `days` to this person's vacation would newly block. Mirrors public.newly_blocked.
export function newlyBlocked(data, personId, days) {
  const had = vacationDays(data, personId)
  const before = blockedWeekendDays(had)
  return blockedWeekendDays([...had, ...days]).filter((d) => !before.includes(d))
}

// "TC has Sat Mar 6 now", or '' if nobody else has any of these days.
export function whoHasNow(data, days) {
  const byPerson = {}
  for (const d of days) if (data.assignments[d]) (byPerson[data.assignments[d].person_id] ??= []).push(d)
  return Object.entries(byPerson).map(([id, list]) => `${data.peopleById[id]?.initials ?? '?'} has ${dayList(list)} now`).join('; ')
}
