// Post-call (#60, #62): the day after a call you're off, and can't be put on call again. If that day belongs to a block,
// the whole block is closed: a Thursday closes the Fri–Sun after it. Inside a block nothing is: Fri–Sun, a holiday
// weekend's Fri–Mon and Thanksgiving's Thu–Sun are each worked by one person. It's worked out from who has which day,
// never stored, so it moves when the call does. Mirrors public.post_call in the database.
//   Building a month: can't be picked, and saving refuses it (public.save_month).
//   Asking for call, approving and swapping: a warning, and the people involved decide.
import { addDays, dayList, packageDays, short } from './dates.js'

// The block a day belongs to (Fri–Sun, with its holiday), or just the day.
const block = (d, holidays) => packageDays(d, holidays, 'no_call')

// The days a call on `d` closes to the same person. Mirrors public.post_call_days.
export function postCallDays(d, holidays) {
  const next = block(addDays(d, 1), holidays)
  return next.includes(d) ? [] : next
}

// The one day whose call closes `d`: the day before it, or the day before its block.
export const callBefore = (d, holidays) => addDays(block(d, holidays)[0], -1)

// Each call with more call in the days it closes, where one of the days in `added` is part of it.
// `has(d)` says whether the person is on call on d once everything has changed.
//   call      the call that makes them post-call
//   days      their call in the days it closes
//   closed    every day it closes
//   onlyCall  that call is what's being added, next to days they already have
export function postCallClashes(data, has, added) {
  const calls = new Set(added.flatMap((d) => [d, callBefore(d, data.holidays)]))
  return [...calls].sort().filter(has).map((call) => {
    const closed = postCallDays(call, data.holidays)
    const days = closed.filter(has)
    return { call, days, closed, onlyCall: !days.some((d) => added.includes(d)) }
  }).filter((c) => c.days.length > 0)
}

// The same for someone taking days, and perhaps giving some away in the same swap.
export function postCallAfter(data, personId, take, give = []) {
  const now = (d) => data.assignments[d]?.person_id === personId
  return postCallClashes(data, (d) => take.includes(d) || (now(d) && !give.includes(d)), take.filter((d) => !now(d)))
}

// "TC is on call Tue Apr 13, so TC is post-call Wed Apr 14", or with "you". '' if there's nothing to say.
export function postCallText(clashes, who = 'you') {
  const you = who === 'you'
  return clashes.map((c) => (c.onlyCall
    ? `${you ? "You're" : `${who} is`} on call ${dayList(c.days)}, and ${short(c.call)} would make ${who} post-call then`
    : `${you ? "You're" : `${who} is`} on call ${short(c.call)}, so ${you ? "you're" : `${who} is`} post-call ${dayList(c.closed)}`)).join('. ')
}

// The short reason next to someone who can't be picked: "post-call: on call Tue Apr 13". When only some of the days being
// filled are closed, it says which: "post-call Mon Nov 8: on call Sun Nov 7".
export const postCallWhy = (clashes, filling = []) => clashes.map((c) => (c.onlyCall
  ? `on call ${dayList(c.days)}, and ${short(c.call)} would make them post-call then`
  : `post-call${filling.some((d) => !c.closed.includes(d)) ? ` ${dayList(c.days)}` : ''}: on call ${short(c.call)}`)).join('; ')
