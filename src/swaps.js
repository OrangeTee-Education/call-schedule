// The three kinds of swap, in the same words everywhere (#36). "Swap" is the general word for all of them.
//   give:  whoever offers gives a day away
//   ask:   they ask for the other person's day (#35)
//   trade: each takes a day from the other, in one offer with one answer
import { dayList, packageFriday, todayIso } from './dates.js'

export const SWAP_NAMES = { give: 'Give away', ask: 'Ask for', trade: 'Trade' }
export const swapKind = (give, take) => (give.length === 0 ? 'ask' : take.length === 0 ? 'give' : 'trade')

// Who ends up with what: "TC takes Sat Mar 6. You take Sat Mar 13."
export function swapMoves(data, { from, to, give, take }) {
  const takes = (id, days) => days.length > 0 &&
    `${id === data.me?.id ? 'You take' : `${data.peopleById[id]?.initials ?? '?'} takes`} ${dayList(days)}.`
  return [takes(to, give), takes(from, take)].filter(Boolean).join(' ')
}

// Every day in an offer, both ways, first day first. `s` is a row of public.swaps.
export const swapDays = (s) => [...s.give_days, ...s.take_days].sort()

// An offer still waiting for an answer. Once its last day has passed it's off both people's My requests, and out of the
// number in the menu (#84). A link to it still opens it, and it can still be declined there.
export const stillOpen = (s) => s.status === 'proposed' && swapDays(s).at(-1) >= todayIso()

// The same as swapMoves, for a saved offer.
export const movesOf = (data, s) => swapMoves(data, { from: s.from_person, to: s.to_person, give: s.give_days, take: s.take_days })

// This person's call days still to come, one list per weekend package (or a day on its own), first day first.
export function upcomingByPackage(data, personId) {
  const groups = {}
  for (const d of Object.keys(data.assignments).sort()) {
    if (d >= todayIso() && data.assignments[d].person_id === personId) (groups[packageFriday(d, data.holidays) ?? d] ??= []).push(d)
  }
  return Object.values(groups).sort((a, b) => a[0].localeCompare(b[0]))
}
