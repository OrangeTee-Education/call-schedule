// A scheduler taking back days of someone's approved vacation, and putting them back (#54): which days, and why not.
// The database (take_back_vacation, put_back_vacation) enforces all of it.
import { addDays, dow, parse, todayIso } from './dates.js'
import { daysOnCall, liveDays } from './timeOff.js'

// The chair is whoever has vacation_scheduler, until the role gets a name of its own (#43).
const isChair = (data, personId) => Boolean(personId) && data.rolesOf(personId).has('vacation_scheduler')
const daysApart = (a, b) => Math.abs(parse(a) - parse(b)) / 864e5

// This person's vacation days still to come, with the request each belongs to: [{ day, request }].
const comingUp = (data, personId) => data.unavailable
  .filter((u) => u.person_id === personId && u.reason === 'vacation' && u.day >= todayIso())
  .map((u) => ({ day: u.day, request: data.requests.find((r) => r.id === u.request_id) }))
  .filter((v) => v.request).sort((a, b) => a.day.localeCompare(b.day))

// Why a scheduler can't take this vacation day back, or '' if they can. The chair's decision is final for everyone else.
const whyKept = (data, r) => (r.status === 'withdrawal_pending' ? 'asked to give it back'
  : isChair(data, r.put_back_by) && !isChair(data, data.me.id) ? 'The chair put it back, so only the chair can take it' : '')

// The vacation around `days`: every day of the requests they belong to, and of any with only a weekend between, so a
// vacation asked for in two parts is one list. [{ day, why }], where `why` is what stops that day being taken back.
export function vacationAround(data, personId, days) {
  const all = comingUp(data, personId)
  const got = new Set(days)
  for (let before = -1; before < got.size;) {
    before = got.size
    for (const v of all) {
      if (all.some((w) => got.has(w.day) && (w.request.id === v.request.id || daysApart(w.day, v.day) <= 3))) got.add(v.day)
    }
  }
  return all.filter((v) => got.has(v.day)).map((v) => ({ day: v.day, why: whyKept(data, v.request) }))
}

// The vacation days that keep this person off `days`: the days themselves, and for a weekend blocked by vacation, the
// Monday after it or the Friday before it. { open: the ones that can be taken back, why: what stops the others }.
export function vacationInTheWay(data, personId, days) {
  if (personId === data.me.id) return { open: [], why: '' }
  const all = comingUp(data, personId)
  const next = { 5: [3], 6: [2, -1], 0: [1, -2] } // Fri: Monday · Sat and Sun: Monday, or the Friday before
  const near = new Set(days.flatMap((d) => {
    const why = data.unavailable.filter((u) => u.person_id === personId && u.day === d).map((u) => u.reason)
    return why.includes('vacation') ? [d] : why.includes('blackout') ? (next[dow(d)] ?? []).map((k) => addDays(d, k)) : []
  }))
  const found = all.filter((v) => near.has(v.day)).map((v) => ({ day: v.day, why: whyKept(data, v.request) }))
  return { open: found.filter((v) => !v.why).map((v) => v.day), why: found.find((v) => v.why)?.why ?? '' }
}

// Everyone else's vacation on this day that a scheduler can open: [{ personId, request }]. One they asked to give back
// isn't here: it's a red tag, decided like any other request.
export const vacationsOn = (data, day) => data.unavailable
  .filter((u) => u.day === day && u.reason === 'vacation' && u.person_id !== data.me.id)
  .map((u) => ({ personId: u.person_id, request: data.requests.find((r) => r.id === u.request_id) }))
  .filter((v) => v.request?.status === 'approved')

// The taken-back request a day belongs to now: the latest, unless they asked for that day again since. Mirrors
// public.taken_back_request.
const takenBackRequest = (data, personId, day) => data.requests
  .filter((r) => r.person_id === personId && r.status === 'taken_back' && r.days.includes(day)
    && !data.requests.some((o) => o.person_id === personId && o.type === 'vacation' && o.id !== r.id && o.days.includes(day) && o.created_at > r.taken_back_at))
  .sort((a, b) => b.taken_back_at.localeCompare(a.taken_back_at))[0] ?? null

// Vacation taken back from other people on this day: [{ personId, request, days, final }]. `days` is everything taken in
// the same go, [{ day, why }], where `why` stops that day being put back. `final` when the chair took it and you aren't the chair.
export function takenBackOn(data, day) {
  if (day < todayIso()) return []
  return data.people.filter((p) => p.id !== data.me.id).flatMap((p) => {
    const request = takenBackRequest(data, p.id, day)
    if (!request) return []
    const together = data.requests.filter((r) => r.person_id === p.id && r.status === 'taken_back'
      && r.taken_back_at === request.taken_back_at && r.taken_back_by === request.taken_back_by)
    const days = together.flatMap((r) => r.days.filter((d) => d >= todayIso() && takenBackRequest(data, p.id, d)?.id === r.id)).sort()
    const asked = data.activeRequests.filter((r) => r.person_id === p.id).flatMap((r) => liveDays(data, r))
    return [{
      personId: p.id, request, final: isChair(data, request.taken_back_by) && !isChair(data, data.me.id),
      days: days.map((d) => ({ day: d, why: daysOnCall(data, p.id, [d]).length ? 'on call then' : asked.includes(d) ? 'has another request' : '' })),
    }]
  })
}
