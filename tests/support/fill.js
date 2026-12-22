// Fills a month's open days the way a scheduler would finish it, for the checks that need a whole month: each day gets
// the first person who isn't off then and isn't post-call (#62). `draft` ({ day: person id }) is what's already picked.
// The rule is written out here on its own, so a mistake in the app's copy can't hide itself.
const ORDER = ['TC', 'SC', 'PD', 'MW', 'PC', 'JG']
const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const THANKSGIVING = '2027-11-25'

// The days worked as one block with this one: Fri–Sun, with a Monday holiday or Thanksgiving. Any other day is on its own.
function blockOf(day, mondays) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
  const friday = day === THANKSGIVING ? shift(day, 1) : mondays.has(day) ? shift(day, -3) : { 5: day, 6: shift(day, -1), 0: shift(day, -2) }[weekday]
  if (!friday) return [day]
  return [shift(friday, -1), friday, shift(friday, 1), shift(friday, 2), shift(friday, 3)]
    .filter((d, i) => (i > 0 || d === THANKSGIVING) && (i < 4 || mondays.has(d)))
}

export async function fillMonth(db, monthIso, draft = {}) {
  const rows = async (sql, args) => (await db.query(sql, args)).rows
  const id = Object.fromEntries((await rows('select initials, id from people')).map((p) => [p.initials, p.id]))
  const has = Object.fromEntries((await rows('select day::text, person_id from assignments')).map((a) => [a.day, a.person_id]))
  Object.assign(has, draft)
  const mondays = new Set((await rows("select observed_date::text as d from holidays where rule = 'monday'")).map((h) => h.d))
  const filled = { ...draft }
  for (const { day } of await rows('select x::text as day from unnest(month_days($1)) x order by x', [monthIso])) {
    if (has[day]) continue
    const cant = new Set((await rows('select person_id from unavailable_days where day = $1', [day])).map((r) => r.person_id))
    const mine = blockOf(day, mondays)
    // Post-call: nobody who has the day before this day's block, or the day after it. A day before a block closes all of it.
    cant.add(has[shift(mine[0], -1)])
    for (const d of blockOf(shift(mine.at(-1), 1), mondays)) if (day === mine.at(-1)) cant.add(has[d])
    has[day] = filled[day] = id[ORDER.find((p) => id[p] && !cant.has(id[p]))]
  }
  return filled
}
