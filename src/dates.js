// Dates are handled as 'YYYY-MM-DD' strings, matching Postgres `date`, so time zones never shift a day.

export const pad = (n) => String(n).padStart(2, '0')
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parse = (s) => {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export const addDays = (s, n) => {
  const d = parse(s)
  d.setDate(d.getDate() + n)
  return iso(d)
}
export const dow = (s) => parse(s).getDay() // 0 = Sunday
export const todayIso = () => iso(new Date())

const fmt = (s, opts) => parse(s).toLocaleDateString('en-US', opts)
export const short = (s) => fmt(s, { weekday: 'short', month: 'short', day: 'numeric' }).replace(',', '') // "Fri Jan 22"
export const long = (s) => fmt(s, { weekday: 'long', month: 'short', day: 'numeric' })
export const monthName = (y, m) => new Date(y, m, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })

// 42 days (6 weeks, Sunday first) covering the month.
export function monthGrid(year, month) {
  const first = new Date(year, month, 1)
  const start = new Date(year, month, 1 - first.getDay())
  return Array.from({ length: 42 }, (_, i) => iso(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)))
}

// Last day to request days in the month of `s` (the deadline day of the month before).
export function requestDeadline(s, deadlineDay = 15) {
  const d = parse(s)
  return iso(new Date(d.getFullYear(), d.getMonth() - 1, deadlineDay))
}

// The same, using the deadline day saved for that day's year (`settings` is keyed by year).
const deadlineFor = (s, settings) => requestDeadline(s, settings[Number(s.slice(0, 4))]?.request_deadline_day ?? 15)

// The Friday of the weekend a day belongs to, or null for a plain weekday. A Monday holiday goes with the weekend
// before it, and Thanksgiving with the one after. Mirrors public.block_friday in the database.
export function blockFriday(s, holidays) {
  const d = dow(s)
  if (d === 5 || d === 6) return addDays(s, 5 - d)
  if (d === 0) return addDays(s, -2)
  if (d === 1 && holidays[s]?.rule === 'monday') return addDays(s, -3)
  if (d === 4 && holidays[s]?.rule === 'thanksgiving') return addDays(s, 1)
  return null
}

// The Friday of the weekend package a day goes with, or null for a day that goes with none (a Tuesday, a Wednesday,
// Veterans Day). Adds the Monday before and the Thursday after to blockFriday. Mirrors public.package_friday.
export function packageFriday(s, holidays) {
  const f = blockFriday(s, holidays)
  if (f) return f
  if (dow(s) === 1) return addDays(s, 4)
  if (dow(s) === 4 && !holidays[s]) return addDays(s, -6)
  return null
}

// The days a call on day `s` covers: the whole weekend package (the Monday before, Fri–Sun and the Thursday after,
// with the holiday variations) from any day in it, or just the day. `kind` 'no_call' gives just the block.
// Mirrors public.package_days in the database; tests/rules.test.js checks the two agree on every day of 2027.
export function packageDays(s, holidays, kind = 'call') {
  const f = kind === 'call' ? packageFriday(s, holidays) : blockFriday(s, holidays)
  if (!f) return [s]
  const rule = (d) => holidays[d]?.rule ?? null
  const out = [f, addDays(f, 1), addDays(f, 2)]
  if (rule(addDays(f, 3)) === 'monday') out.push(addDays(f, 3))
  if (rule(addDays(f, -1)) === 'thanksgiving') out.push(addDays(f, -1))
  if (kind === 'call') {
    if (rule(addDays(f, -4)) !== 'monday') out.push(addDays(f, -4)) // the Monday before, unless it's the weekend before's holiday
    if (rule(addDays(f, 6)) === null) out.push(addDays(f, 6)) // the Thursday after, unless it's a holiday of its own
  }
  return [...new Set(out)].sort()
}

// The first of the month a day's schedule is built in ('YYYY-MM'): its weekend package's Friday's month, or its own.
// Mirrors public.schedule_month.
export const scheduleMonth = (s, holidays) => (packageFriday(s, holidays) ?? s).slice(0, 7)

// The month as a phone shows it (#11): without the last week, unless one of its days is in the month or goes with one
// of the month's weekends. December 2026 drops Jan 3–9; April 2027 keeps May 2–8, for Sun May 2 and Thu May 6.
export function phoneGrid(year, month, holidays) {
  const days = monthGrid(year, month)
  const ym = `${year}-${pad(month + 1)}`
  const belongs = (d) => d.startsWith(ym) || scheduleMonth(d, holidays) === ym
  return days.slice(35).some(belongs) ? days : days.slice(0, 35)
}

// The month as it's printed (#12): only the weeks with a day in it, so four, five or six. April 2027 stops at Sat May 1.
export function printGrid(year, month) {
  const days = monthGrid(year, month)
  const last = days.findLastIndex((d) => d.startsWith(`${year}-${pad(month + 1)}`))
  return days.slice(0, Math.ceil((last + 1) / 7) * 7)
}

// Last day to ask for these days. Every day of a weekend package follows its Friday's deadline, even if it crosses
// into another month; other days follow their own month's. Mirrors public.days_deadline in the database.
export function daysDeadline(days, { holidays, settings }) {
  const sorted = [...days].sort()
  const friday = sorted.map((d) => packageFriday(d, holidays)).filter(Boolean).sort()[0]
  return deadlineFor(friday ?? sorted[0], settings)
}

// Compact list of dates, e.g. "Fri Jan 22 – Sun Jan 24, Thu Jan 28".
export function dayList(days) {
  const sorted = [...days].sort()
  const runs = []
  for (const d of sorted) {
    const last = runs[runs.length - 1]
    if (last && addDays(last[1], 1) === d) last[1] = d
    else runs.push([d, d])
  }
  return runs.map(([a, b]) => (a === b ? short(a) : `${short(a)} – ${short(b)}`)).join(', ')
}

// Every day from start to end, or none if the dates aren't filled in yet.
export function daysBetween(start, end) {
  const days = []
  if (start && end) for (let d = start; d <= end; d = addDays(d, 1)) days.push(d)
  return days
}

// The weekend days these vacation days block (#40): a Monday blocks the Fri–Sun before it, and a Friday the Sat–Sun
// after it. Holidays don't extend it. Mirrors public.blocked_weekend_days in the database.
export function blockedWeekendDays(list) {
  const days = new Set(list)
  const next = { 1: [-3, -2, -1], 5: [1, 2] }
  const out = [...days].flatMap((d) => (next[dow(d)] ?? []).map((k) => addDays(d, k)))
  return [...new Set(out)].filter((d) => !days.has(d)).sort()
}

// When something was sent, to the minute: "Wed Dec 2, 2:14 PM".
export const sentAt = (ts) => new Date(ts).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  .replace(/^(\w+), /, '$1 ')

// The same with its year, for a printed page: "Mon Apr 19, 2027, 2:14 PM".
export const printedAt = (d) => d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  .replace(/^(\w+), /, '$1 ')

// What one day on call adds to someone's counts. Mirrors public.day_credits in the database:
// weekday = a non-holiday Mon–Thu; holiday = an observed holiday; weekend = 1/3 for each Fri–Sun day, when its whole
// block lies in one year.
export function dayCredit(s, holidays) {
  const d = dow(s)
  const holiday = Boolean(holidays[s])
  const weekendDay = d === 5 || d === 6 || d === 0
  const friday = weekendDay ? addDays(s, d === 0 ? -2 : 5 - d) : null
  return {
    weekdays: d >= 1 && d <= 4 && !holiday ? 1 : 0,
    weekend_blocks: friday && friday.slice(0, 4) === addDays(friday, 2).slice(0, 4) ? 1 / 3 : 0,
    holidays: holiday ? 1 : 0,
    total: 1,
  }
}
