// Post-call (#60): whoever is on call on a Thursday is off the Fri–Sun right after it. It's worked out from who has
// which day, never stored, so it moves when the Thursday does. Thanksgiving is the exception: that Thursday and its
// weekend are one package. Mirrors public.post_call in the database.
//   Building a month: can't be picked, and saving refuses it (public.save_month).
//   Asking for call: refused, unless it's two weekends in a row (public.submit_request).
//   Approving and swapping: a warning, and the people involved decide.
import { addDays, dayList, dow, short } from './dates.js'

// The Thursday that a Fri, Sat or Sun is post-call from, or null for other days and for Thanksgiving weekend.
export function thursdayBefore(d, holidays) {
  const back = { 5: -1, 6: -2, 0: -3 }[dow(d)]
  const t = back && addDays(d, back)
  return t && holidays[t]?.rule !== 'thanksgiving' ? t : null
}

// Each Thursday call with call in the Fri–Sun after it, where one of the days in `added` is part of it.
// `has(d)` says whether the person is on call on d once everything has changed.
//   onlyThursday  the Thursday is what's being added, to a weekend they already have
//   twoWeekends   they have the weekend before that Thursday too, so this is two weekends in a row
export function postCallClashes(data, has, added) {
  const thursdays = new Set(added.map((d) => (dow(d) === 4 && data.holidays[d]?.rule !== 'thanksgiving' ? d : thursdayBefore(d, data.holidays))).filter(Boolean))
  return [...thursdays].sort().filter(has).map((thursday) => {
    const weekend = [1, 2, 3].map((k) => addDays(thursday, k)).filter(has)
    return {
      thursday,
      weekend,
      onlyThursday: !weekend.some((d) => added.includes(d)),
      twoWeekends: [-6, -5, -4].some((k) => has(addDays(thursday, k))),
    }
  }).filter((c) => c.weekend.length > 0)
}

// The same for someone taking days, and perhaps giving some away in the same swap.
export function postCallAfter(data, personId, take, give = []) {
  const now = (d) => data.assignments[d]?.person_id === personId
  return postCallClashes(data, (d) => take.includes(d) || (now(d) && !give.includes(d)), take.filter((d) => !now(d)))
}

const blocked = (c) => dayList([1, 2, 3].map((k) => addDays(c.thursday, k)))

// "TC is on call Thu Apr 15, so TC is post-call Fri Apr 16 – Sun Apr 18", or with "you". '' if there's nothing to say.
export function postCallText(clashes, who = 'you') {
  const you = who === 'you'
  return clashes.map((c) => (c.onlyThursday
    ? `${you ? "You're" : `${who} is`} on call ${dayList(c.weekend)}, and ${short(c.thursday)} would make ${who} post-call then`
    : `${you ? "You're" : `${who} is`} on call ${short(c.thursday)}, so ${you ? "you're" : `${who} is`} post-call ${blocked(c)}`)).join('; ')
}

// The short reason next to someone who can't be picked: "post-call: on call Thu Apr 15".
export const postCallWhy = (clashes) => clashes.map((c) => (c.onlyThursday
  ? `on call ${dayList(c.weekend)}, and ${short(c.thursday)} would make them post-call then`
  : `post-call: on call ${short(c.thursday)}`)).join('; ')
