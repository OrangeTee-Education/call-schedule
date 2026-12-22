// Vacation on the calendar (#40): what a request would do, so the card can say so before it's sent. The database
// (submit_request, notes_for, give_back_day) enforces all of it.
import { addDays, blockedWeekendDays, dayList, todayIso } from './dates.js'
import { daysOnCall, liveDays, newlyBlocked, requestClash, vacationDays } from './timeOff.js'

// Call days this person asked to withdraw that a scheduler can still release. Mirrors public.days_being_released.
export const daysBeingReleased = (data, personId) => data.activeRequests
  .filter((r) => r.person_id === personId && r.type === 'call' && r.status === 'withdrawal_pending')
  .flatMap((r) => r.days.filter((d) => {
    const a = data.assignments[d]
    return d >= todayIso() && a?.person_id === personId && a.request_id === r.id && a.source === 'committed'
  }))

// Asking for these days, in any order and with any gaps:
//   have      already in a vacation request of theirs, so not sent again
//   ask       the new days: what the request will be for
//   blocked   weekend days it would also keep them off call
//   keeps     call in one of those weekends: they keep it, and the scheduler sees a note
//   postCall  days right after a call, so already off
//   releasing call days they asked to withdraw: the vacation waits for that
//   onCall, clash, passed   what stops it: call on those days, another request on them, days that have passed
//   nothing   the only new day is post-call, so there's nothing to ask for
export function vacationAsk(data, personId, picked) {
  const days = [...new Set(picked)].sort()
  const mine = new Set(data.activeRequests.filter((r) => r.person_id === personId && r.type === 'vacation').flatMap((r) => liveDays(data, r)))
  const have = days.filter((d) => mine.has(d))
  const ask = days.filter((d) => !mine.has(d))
  const going = new Set(daysBeingReleased(data, personId))
  const working = (list) => daysOnCall(data, personId, list).filter((d) => !going.has(d))
  const near = newlyBlocked(data, personId, ask).filter((d) => d >= todayIso())
  const keeps = working(near)
  const postCall = ask.filter((d) => working([addDays(d, -1)]).length > 0 && working([d]).length === 0)
  const passed = ask.filter((d) => d < todayIso())
  const releasing = ask.filter((d) => going.has(d))
  const onCall = working(ask)
  const clash = requestClash(data, personId, 'vacation', ask).filter((d) => !onCall.includes(d))
  const nothing = ask.length === 1 && postCall.length === 1
  return { have, ask, blocked: near.filter((d) => !keeps.includes(d)), keeps, postCall, releasing, onCall, clash, passed, nothing,
    canSend: ask.length > 0 && !nothing && onCall.length + clash.length + passed.length === 0 }
}

// Why these days can't be asked for, or '' if they can.
export function whyNot({ have, passed, onCall, clash }) {
  if (passed.length) return `${dayList(passed)} already passed. Pick days from today on.`
  if (have.length) return `You already have a vacation request for ${dayList(have)}.`
  if (onCall.length) return `You're on call ${dayList(onCall)}. That call has to go first: swap it, or ask to withdraw it if it came from your own request.`
  if (clash.length) return `You already have another request that includes ${dayList(clash)}. Delete or withdraw that one first.`
  return ''
}

// Weekend days that open up when these days come off their vacation. Mirrors public.weekends_opened.
export function weekendsOpened(data, personId, days) {
  const still = blockedWeekendDays(vacationDays(data, personId).filter((d) => !days.includes(d)))
  return [...new Set(data.unavailable.filter((u) => u.person_id === personId && u.reason === 'blackout' && u.day >= todayIso()
    && !still.includes(u.day)).map((u) => u.day))].sort()
}
