// Who is off, and which requests still need a decision. These mirror the checks in the database
// (20261216000001_block_call_on_days_off.sql and 20261216000002_weekend_follows_its_friday.sql), which are what actually enforce the rules. Here they
// only let the app say so before someone presses the button.
import { addDays, blockedWeekendDays, dayList, dow } from './dates.js'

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

const firstDayFirst = (a, b) => a.days[0].localeCompare(b.days[0])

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

// Days of an approved call request that are already on a finished schedule. Withdrawing doesn't release those.
export const daysFinished = (data, r) => r.type !== 'call' ? [] : r.days.filter((d) => {
  const a = data.assignments[d]
  return a?.request_id === r.id && a.person_id === r.person_id && a.source === 'confirmed'
})

// Who can normally decide a request: "PC" or "PD".
export const decider = (data, r) =>
  data.people.filter((p) => data.rolesOf(p.id).has(r.approver_role)).map((p) => p.initials).join(' or ')

// Days of an approved no call or vacation that the person gave up by taking a call in a swap.
export const daysGivenUp = (data, r) =>
  r.type === 'call' || !['approved', 'withdrawal_pending'].includes(r.status) ? []
    : r.days.filter((d) => !data.unavailable.some((u) => u.request_id === r.id && u.day === d))
