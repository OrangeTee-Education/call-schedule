// What happened, in plain words (#8): turns what public.history says into one card per request, with its steps oldest
// first, and into one day's trail. The database decides who may see what; this only words it.
//
// A card is { key, kind, title, days, start, steps, others, ... }. A step is { id, at, text, note, days, full, person }:
//   text    what it says on the card: "PC approved it"
//   full    what it says in a day's trail, where the card's title isn't there: "PC approved JG's call request"
//   told    what it says on My requests to someone it happened to, where that isn't `full` (src/myRequests.js, #84)
//   line    what it says on My requests under the swap it's about, and `then` who takes what: "SC declined it"
//   people  for a load or a saved month: who got which of its days, { day: person id }
import { dayList, long, monthName, printedAt, sentAt, short, todayIso } from './dates.js'

const KIND = { call: 'call', no_call: 'no call', vacation: 'vacation' }
export const ADJ = { call: 'call', no_call: 'no-call', vacation: 'vacation' } // "MW's no-call request"
const ROLE = { admin: 'a scheduler', call_scheduler: 'a scheduler', vacation_scheduler: 'the chair' } // the app's words for people (#88)
const DATABASE = 'A fix in the database' // done in the SQL editor, so the log has no person

// The kinds to pick from on the page. A request with a swap in it is under Swaps too.
export const KINDS = [['', 'Everything'], ['call', 'Call'], ['no_call', 'No call'], ['vacation', 'Vacation'], ['swap', 'Swaps'],
  ['schedule', 'Saved months and loads'], ['settings', 'Settings and holidays'], ['account', 'Accounts']]

// When a step happened: "Mon Jan 11, 7:52 PM", with the year when it isn't this one.
export const stepAt = (ts) => (new Date(ts).getFullYear() === new Date().getFullYear() ? sentAt(ts) : printedAt(new Date(ts)))
const monthOf = (d) => monthName(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1)
const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th'}`
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`
const same = (a, b) => a.length === b.length && a.every((d) => b.includes(d))

// Every card in `entries` (what public.history returned), in the order people asked. `you` is only for My requests: the
// person it's talking to, so "PC approved JG's call request" says "PC approved your call request" to JG (#84).
export function historyCards(entries, data, you = null) {
  const isYou = (id) => you !== null && id === you
  const ini = (id) => (isYou(id) ? 'you' : data.peopleById[id]?.initials ?? 'Someone no longer in the app')
  const whose = (id) => (isYou(id) ? 'your' : `${ini(id)}'s`)
  const has = (id) => `${ini(id)} ${isYou(id) ? 'have' : 'has'}`
  const takes = (id) => `${ini(id)} ${isYou(id) ? 'take' : 'takes'}`
  const cards = new Map()
  const card = (key, make) => {
    if (!cards.has(key)) cards.set(key, { key, days: [], steps: [], others: [], ...make() })
    return cards.get(key)
  }
  const add = (c, e, step) => {
    const s = { id: e.id, at: e.at, by: e.by, days: [], ...step }
    s.full ??= s.text
    c.start ??= e.at
    c.steps.push(s)
    return s
  }

  // Everything done in one click has the same time and the same person.
  const actions = new Map()
  for (const e of entries) {
    const k = `${e.at} ${e.by}`
    if (!actions.has(k)) actions.set(k, [])
    actions.get(k).push(e)
  }

  const parts = {}    // each part of a request: { key, status, days } as it is so far
  const cameFrom = {} // the request behind each day on call, so a swap of it goes on that request's card
  const swapCards = {} // each swap's cards

  for (const all of actions.values()) {
    const of = (table) => all.filter((e) => e.table === table)
    const assigned = of('assignments')
    const decided = new Set(of('requests').filter((e) => e.action !== 'INSERT').map((e) => e.part))
    const asked = new Set(of('requests').map((e) => e.part))
    const merged = {} // several parts of one vacation, taken back in one click, are one step

    for (const e of of('requests')) request(e, assigned, merged, of('requests'))
    for (const e of of('swaps')) swap(e)
    // Days a request put on the schedule, or took off it, are part of that request's step. A day that moved isn't.
    schedule(all, assigned.filter((e) => e.action === 'UPDATE' || !asked.has(e.request)), of('month_saves')[0], of('swaps').length > 0)

    // Time off that ended because of a call, not because the request itself changed. My requests also hears about time off
    // a fix put there.
    for (const e of of('unavailable_days')) {
      if (e.action === 'INSERT') {
        if (!asked.has(e.request)) add(card(`off:${e.id}`, () => ({ kind: 'schedule', title: 'A change to time off' })), e, { text: `${DATABASE} marked ${ini(e.was)} off ${dayList(e.days)}`, days: e.days })
        continue
      }
      const c = cards.get(parts[e.request]?.key) ?? (you && card(`off:${e.id}`, () => ({ kind: 'schedule', title: 'A change to time off' })))
      if (!c || decided.has(e.request)) continue
      const why = !e.by ? `. ${DATABASE}` : of('swaps').length ? ', because of a call taken in a swap' : ', because a call then was approved'
      add(c, e, { text: `${ini(e.was)} ${isYou(e.was) ? 'are' : 'is'} no longer off ${dayList(e.days)}${why}`, days: e.days })
    }
    // A swap leaves the request behind a day; giving it to someone else any other way doesn't.
    for (const e of assigned) for (const d of e.days) cameFrom[d] = e.action === 'INSERT' || (e.action === 'UPDATE' && of('swaps').length) ? e.request : null
    others(all)
  }

  // One change to a request. `r` is how it is now.
  function request(e, assigned, merged, all) {
    const r = e.new ?? e.old
    const was = e.old
    const who = ini(r.person_id)
    const by = e.by ? ini(e.by) : DATABASE
    // Someone's request that only changed because some of its days became a request of their own.
    const split = all.some((x) => x.action !== e.action && x.action !== 'DELETE' && (x.new ?? x.old).person_id === r.person_id)
    const fixed = !e.by && !split && Boolean(data.peopleById[r.person_id])
    if (e.action === 'INSERT' && r.status !== 'pending' && !fixed) { // some of its days, now a request of their own
      parts[e.part] = { key: e.key, status: r.status, days: r.days }
      return
    }
    const c = card(e.key, () => ({ kind: r.type, person: r.person_id, title: `${who} asked for ${KIND[r.type]}`, days: r.days, status: r.status }))
    const theirs = `${whose(r.person_id)} ${ADJ[r.type]} request`
    parts[e.part] = { key: e.key, status: r.status, days: r.days }
    if (e.part === e.key) Object.assign(c, { status: r.status, decidedBy: r.decided_by })
    if (e.action === 'INSERT' && fixed) return add(c, e, { text: `${by} added it`, full: `${by} added ${theirs}`, note: r.note, days: r.days })
    if (e.action === 'INSERT') return add(c, e, { text: `${who} asked`, full: `${who} asked for ${KIND[r.type]}`, note: r.note, days: r.days })
    if (e.action === 'DELETE') {
      if (e.part === e.key) Object.assign(c, { status: 'removed', ended: e.at })
      return add(c, e, { text: `${by} removed it`, full: `${by} removed ${theirs}`, days: r.days })
    }
    const list = dayList(r.days)
    if (was.status === r.status) { // only its days changed: a fix, or some became a request of their own
      return fixed && !same(was.days, r.days) ? add(c, e, { text: `${by} changed its days to ${list}`, full: `${by} changed the days of ${theirs} to ${list}`, days: r.days }) : undefined
    }
    const whole = same(r.days, c.days)
    const note = was.decided_at !== r.decided_at ? r.decision_note : r.status === 'taken_back' ? r.taken_back_note : null
    // The days that really came off the schedule. A day on a finished schedule, or one swapped away, stays.
    const off = r.type === 'call' ? assigned.filter((a) => a.action === 'DELETE' && a.request === e.part).flatMap((a) => a.days) : r.days
    const cameOff = e.ended || same(off, r.days) ? '' : off.length ? `. Only ${dayList(off)} came off the schedule` : '. No days came off the schedule'
    const step = (text, full) => {
      const s = merged[`${e.key} ${was.status} ${r.status}`]
      if (s) { // the next part of the same vacation
        s.days = [...s.days, ...r.days].sort()
        Object.assign(s, s.word(dayList(s.days)))
        return s
      }
      return add(c, e, { text, full: full ?? text, note, days: was.days })
    }
    const change = `${was.status} ${r.status}`
    if (was.status === 'pending') {
      if (c.decided === undefined) c.decided = e.at
      if (r.status === 'approved') {
        const less = same(was.days, r.days) ? 'it' : `${list}`
        return step(`${by} approved ${less}`, `${by} approved ${theirs}`).days = r.days
      }
      c.ended = e.at
      return r.status === 'denied' ? step(`${by} denied it`, `${by} denied ${theirs}`) : step(`${by} took the request back`, `${by} took back the ${ADJ[r.type]} request`)
    }
    if (change === 'approved withdrawal_pending') {
      return r.type === 'vacation' ? step(`${by} asked to give back ${list}`, `${by} asked to give back ${list} of the vacation`)
        : step(`${by} asked to withdraw it`, `${by} asked to withdraw the ${ADJ[r.type]} request`)
    }
    if (change === 'withdrawal_pending withdrawn') {
      if (whole) c.ended = e.at
      return step(`${by} released ${whole ? 'it' : list}${cameOff}`, `${by} released ${whose(r.person_id)} ${KIND[r.type]}${cameOff}`)
    }
    if (change === 'withdrawal_pending approved') return step(`${by} kept ${whole ? 'it' : list} as it was`, `${by} kept ${whose(r.person_id)} ${KIND[r.type]} as it was`)
    if (change === 'approved denied' || change === 'denied approved') { // overruled, or someone changing their own decision
      const now = r.status === 'approved' ? 'approved' : 'denied'
      if (now === 'denied') c.ended = e.at
      else delete c.ended
      const over = e.by && was.decided_by && was.decided_by !== e.by ? `${by} overruled ${ini(was.decided_by)} and` : e.by ? `${by} changed the decision and` : by
      return step(`${over} ${now} it${now === 'denied' ? cameOff : ''}`, `${over} ${now} ${theirs}${now === 'denied' ? cameOff : ''}`)
    }
    if (r.status === 'taken_back' || was.status === 'taken_back') {
      const [verb, from] = r.status === 'taken_back' ? ['took back', 'from'] : ['put back', 'of']
      const word = (days) => ({ text: `${by} ${verb} ${days}`, full: `${by} ${verb} ${days} ${from} ${whose(r.person_id)} vacation` })
      const s = step(word(list).text, word(list).full)
      if (!s.word) { s.word = word; s.days = r.days; merged[`${e.key} ${was.status} ${r.status}`] = s }
      return s
    }
    return step(`${by} changed it from ${was.status} to ${r.status}`, `${by} changed ${theirs} from ${was.status} to ${r.status}`)
  }

  // A swap: a step on the card of the request its days came from, or a card of its own.
  function swap(e) {
    const s = e.new ?? e.old
    const days = [...s.give_days, ...s.take_days].sort()
    const [from, to] = [ini(s.from_person), ini(s.to_person)]
    const by = e.by ? ini(e.by) : DATABASE
    const trade = s.give_days.length > 0 && s.take_days.length > 0
    const would = s.give_days.length ? `${to} would have taken ${dayList(s.give_days)}${trade ? `, and ${from} ${dayList(s.take_days)}` : ''}` : `${from} would have taken ${dayList(s.take_days)}`
    const now = [s.give_days.length && `${has(s.to_person)} ${dayList(s.give_days)}`, s.take_days.length && `${has(s.from_person)} ${dayList(s.take_days)}`].filter(Boolean).join(', and ')
    swapCards[e.key] ??= [...new Set(days.map((d) => parts[cameFrom[d]]?.key).filter((k) => k && cards.has(k)))]
    const on = swapCards[e.key].length ? swapCards[e.key].map((k) => cards.get(k))
      : [card(`swap:${e.key}`, () => ({ kind: 'swap', people: [s.from_person, s.to_person], title: `${from} offered ${to} a ${trade ? 'trade' : 'swap'}`, days }))]
    const put = (step) => { for (const c of on) { c.swaps = true; add(c, e, { days, ...step }); if (c.kind === 'swap') c.status = s.status } }
    if (e.action === 'INSERT') {
      put({ note: s.note, line: trade ? `${from} offered it` : `${from} asked`, then: would, text: trade ? `${from} offered ${to} a trade: ${takes(s.to_person)} ${dayList(s.give_days)}, and ${takes(s.from_person)} ${dayList(s.take_days)}`
        : s.give_days.length ? `${from} asked ${to} to take ${dayList(s.give_days)}` : `${from} asked ${to} for ${dayList(s.take_days)}` })
    } else if (e.action === 'DELETE') put({ text: `${by} removed the swap between ${from} and ${to}` })
    else if (e.old.status !== s.status) {
      put({ line: `${by} ${s.status} it`, then: s.status === 'confirmed' ? `Now ${now}` : would, text: { confirmed: `${by} confirmed ${whose(s.from_person)} ${trade ? 'trade' : 'swap'}. Now ${now}`, declined: `${by} declined ${whose(s.from_person)} ${trade ? 'trade' : 'swap'}`,
        cancelled: `${by} cancelled the offer to ${to}` }[s.status] ?? `${by} changed the swap to ${s.status}` })
    }
  }

  // Days put on the schedule, or moved, other than by a request or a swap: a saved month, the old Enter schedule page, a
  // load, or a fix in the SQL editor.
  function schedule(all, assigned, save, swapped) {
    const by = all[0].by ? ini(all[0].by) : DATABASE
    if (!save && (swapped || assigned.length === 0)) return
    const people = Object.fromEntries(assigned.flatMap((e) => e.days.map((d) => [d, e.now])))
    const days = Object.keys(people).sort()
    const added = assigned.filter((e) => e.action === 'INSERT')
    const moved = assigned.filter((e) => e.action === 'UPDATE')
    const movedText = (list) => list.map((e) => `${dayList(e.days)} went from ${ini(e.was)} to ${ini(e.now)}`).join('. ')
    // To one of the people it happened to: "gave your day to TC". It names the days only if they went different ways.
    const handedOver = (list) => {
      const day = (x) => (list.length > 1 ? dayList(x.days) : x.days.length > 1 ? 'days' : 'day')
      const yours = list.filter((x) => isYou(x.now)).map((x) => `${whose(x.was)} ${day(x)}`)
      const rest = list.filter((x) => !isYou(x.now)).map((x) => `gave ${whose(x.was)} ${day(x)} to ${ini(x.now)}`)
      return [...rest, yours.length && `gave you ${yours.join(' and ')}`].filter(Boolean).join(', and ')
    }
    const e = save ?? assigned[0]
    const month = (key) => card(`month:${key}`, () => ({ kind: 'schedule', title: `${monthOf(key)} schedule`, month: key }))

    if (save) {
      const key = save.month.slice(0, 7)
      const filled = save.changed - save.moved.length
      const c = month(key)
      c.days = [...new Set([...c.days, ...days])].sort()
      const went = save.moved.length ? `${filled ? '. ' : ': '}${save.moved.map((x) => `${short(x.day)} went from ${x.from} to ${x.to}`).join(', ')}` : ''
      add(c, e, { text: `${by} saved it${filled ? `: ${plural(filled, 'open day')} filled in` : ''}${went}${filled || went ? '' : ', with nobody changed'}`,
        told: `${by} ${handedOver(moved)} when saving ${monthOf(key).split(' ')[0]}`,
        days, people, dayText: (d) => `${by} saved ${monthOf(key)}, with ${ini(people[d])} on this day` })
    } else if (!you && all[0].by && assigned.every((x) => x.action !== 'DELETE' && x.source === 'confirmed')) { // the old Enter schedule page (before #32)
      const key = e.middle.slice(0, 7) // the month it was for: most of its days
      const c = month(key)
      c.days = [...new Set([...c.days, ...days])].sort()
      const n = added[0]?.total ?? 0
      add(c, e, { text: `${by} entered it${n ? `: ${plural(n, 'day')} filled in` : ''}${moved.length ? `. ${movedText(moved)}` : ''}`,
        days, people, dayText: (d) => `${by} entered ${monthOf(key)}, with ${ini(people[d])} on this day` })
    } else if (!you && !all[0].by && added.length && added.length === assigned.length && added.every((x) => !x.request)
        && (added[0].source === 'confirmed' ? added[0].total >= 365 : added.every((x) => x.source === 'committed'))) { // a year, or the holiday sign-up (mirrored by public.my_entries)
      const year = days[0].slice(0, 4)
      const signUp = added[0].source === 'committed'
      const name = signUp ? `${year} holiday sign-up` : `${year} schedule`
      const c = card(`load:${name}`, () => ({ kind: 'schedule', title: `${name[0].toUpperCase()}${name.slice(1)}` }))
      c.days = [...new Set([...c.days, ...days])].sort()
      add(c, e, { text: `Loaded into the app: ${plural(added[0].total, 'day')}`, days, people, dayText: (d) => `Loaded with the ${name}, with ${ini(people[d])} on this day` })
    } else {
      const c = card(`fix:${e.id}`, () => ({ kind: 'schedule', title: 'A change to the schedule', days: assigned.flatMap((x) => x.days).sort() }))
      for (const x of assigned) {
        const what = x.action === 'INSERT' ? `put ${ini(x.now)} on ${dayList(x.days)}` : x.action === 'DELETE' ? `took ${ini(x.was)} off ${dayList(x.days)}` : `moved ${dayList(x.days)} from ${ini(x.was)} to ${ini(x.now)}`
        add(c, x, { text: `${by} ${what}`, days: x.days })
      }
    }
    // Someone who lost a day of their request hears it on that request's card too.
    for (const x of moved) {
      const c = cards.get(parts[x.request]?.key)
      if (c) add(c, x, { text: `${by} ${x.now === x.by ? `took ${dayList(x.days)}` : `gave ${dayList(x.days)} to ${ini(x.now)}`}${save ? ` when saving ${monthOf(save.month)}` : ''}`, days: x.days, quiet: true })
    }
  }

  // Settings, holidays, accounts, and a line written by hand.
  function others(all) {
    const byAccount = all.some((e) => e.table === 'account_requests')
    for (const e of all) {
      const by = e.by ? ini(e.by) : DATABASE
      const r = e.new ?? e.old
      if (e.table === 'settings') {
        const c = card(`settings:${e.key}`, () => ({ kind: 'settings', title: `Settings for ${e.key}` }))
        if (e.action !== 'UPDATE') add(c, e, { text: `${by} ${e.action === 'INSERT' ? 'added' : 'removed'} them` })
        else {
          const o = e.old
          const list = [
            o.request_deadline_day !== r.request_deadline_day && `moved the request deadline from the ${ordinal(o.request_deadline_day)} to the ${ordinal(r.request_deadline_day)}`,
            JSON.stringify(o.weekend_target) !== JSON.stringify(r.weekend_target) && `changed the weekend target from ${o.weekend_target.high} and ${o.weekend_target.low} to ${r.weekend_target.high} and ${r.weekend_target.low}`,
            o.timezone !== r.timezone && `changed the time zone from ${o.timezone} to ${r.timezone}`].filter(Boolean)
          if (list.length) add(c, e, { text: `${by} ${list.join(', and ')}` })
        }
      } else if (e.table === 'holidays') {
        const c = card(`holiday:${e.key}`, () => ({ kind: 'settings', title: `Holiday: ${r.name}`, days: [r.observed_date] }))
        add(c, e, { days: [r.observed_date], text: `${by} ${{ INSERT: 'added', DELETE: 'removed', UPDATE: 'changed' }[e.action]} ${r.name}, ${long(r.observed_date)}` })
      } else if (e.table === 'history') add(card(`note:${e.id}`, () => ({ kind: 'schedule', title: 'About this history' })), e, { text: e.text })
      else if (e.table === 'account_requests') {
        const name = e.initials ?? e.full_name ?? 'Someone'
        const c = card(`account:${e.key}`, () => ({ kind: 'account', title: `${name} asked for an account` }))
        c.status = e.now ?? 'removed'
        if (e.action === 'INSERT') add(c, e, { text: `${name}${e.full_name && e.initials ? ` (${e.full_name})` : ''} signed up` })
        else if (e.was !== e.now) add(c, e, { text: `${by} ${{ approved: `approved it. They're ${name} on the schedule`, denied: 'denied it' }[e.now] ?? 'removed it'}`, note: e.was === 'pending' ? e.note : null })
      } else if (e.table === 'people' && !byAccount) {
        const c = card(`person:${e.key}:${e.id}`, () => ({ kind: 'account', title: e.action === 'DELETE' ? `${e.initials} left the app` : `${e.initials}'s account` }))
        add(c, e, { text: e.action === 'DELETE' ? `${by} removed ${e.initials} from the app` : `${e.initials} signed up with the email already on file` })
      } else if (e.table === 'user_roles') {
        const c = card(`role:${e.key}`, () => ({ kind: 'account', title: `${ini(e.key)}'s role` }))
        add(c, e, { text: `${by} ${e.action === 'DELETE' ? `removed ${ini(e.key)} as` : `made ${ini(e.key)}`} ${ROLE[e.role] ?? e.role}` })
      }
    }
  }

  const list = [...cards.values()].filter((c) => c.steps.length > 0).sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.steps[0].id - b.steps[0].id))
  for (const c of list) c.others = competing(c, list, ini)
  return list
}

// Who else asked for the same days while this request was waiting, or already had them then. Call competes with call, and
// time off with time off. It only says what happened: the app doesn't know why a scheduler decided what they did.
const RIVALS = { call: 'call', no_call: 'off', vacation: 'off' }
function competing(c, list, ini) {
  if (!RIVALS[c.kind]) return []
  const until = c.decided ?? c.ended // while it waits, it's open-ended
  return list.filter((o) => o !== c && RIVALS[o.kind] === RIVALS[c.kind] && o.person !== c.person && o.days.some((d) => c.days.includes(d))
    && (!until || o.start < until) && (!o.ended || o.ended > c.start)).map((o) => {
    const shared = o.days.filter((d) => c.days.includes(d))
    const when = stepAt(o.start)
    const day = when.slice(0, when.lastIndexOf(',')) // without the time, unless both were sent the same day
    const other = o.kind === c.kind ? '' : `${KIND[o.kind]} `
    const what = shared.length === c.days.length ? `${other ? `${other}on ` : ''}the same days` : `${other}${other ? 'on ' : ''}${dayList(shared)} too,`
    const by = o.decidedBy ? ini(o.decidedBy) : null
    const became = { pending: 'It\'s still waiting', approved: `${by} approved it`, denied: `${by} denied it`, withdrawal_pending: `${by} approved it`,
      withdrawn: 'It was taken back', taken_back: 'It was approved, then taken back', removed: 'It was removed' }[o.status]
    return { key: o.key, day: o.days[0], who: ini(o.person),
      text: `${ini(o.person)} asked for ${what} on ${stepAt(c.start).startsWith(day) ? when : day}, ${o.start < c.start ? 'before' : 'after'} ${ini(c.person)}. ${became}.` }
  })
}

// The cards with something to do with this month ('2027-04'). What has no day of its own (settings, an account) was
// already picked by when it happened.
export const cardsIn = (cards, month) => cards.filter((c) => (c.month ? c.month === month : c.days.length === 0 || c.days.some((d) => d.startsWith(month))))

// The cards someone picked: one person's requests and their own swaps, and one kind.
export const cardsFor = (cards, { person, kind }) => cards.filter((c) => (!person || c.person === person || c.people?.includes(person))
  && (!kind || c.kind === kind || (kind === 'swap' && c.swaps)))

// Everything that happened to one day, oldest first. A swap on two cards is there once.
export function dayTrail(cards, day) {
  const seen = new Set()
  return cards.flatMap((c) => c.steps).filter((s) => s.days.includes(day) && !s.quiet && !seen.has(s.id) && seen.add(s.id))
    .sort((a, b) => a.id - b.id).map((s) => ({ id: s.id, at: s.at, text: s.dayText?.(day) ?? s.full }))
}

// "SC: Mon Apr 5, Fri Apr 9 – Sun Apr 11", for the days of a saved month or a load, by initials.
export function byPerson(people, data) {
  const lists = {}
  for (const [d, id] of Object.entries(people)) (lists[data.peopleById[id]?.initials ?? '?'] ??= []).push(d)
  return Object.entries(lists).sort(([a], [b]) => a.localeCompare(b)).map(([who, days]) => ({ who, days: dayList(days) }))
}

// An offer nobody answered, or a request nobody decided, before its last day passed (#84). Everything else is as it stands.
export const endedAs = (status, days) => (!days.length || days.at(-1) >= todayIso() ? status
  : { proposed: 'unanswered', pending: 'undecided', withdrawal_pending: 'undecided' }[status] ?? status)
