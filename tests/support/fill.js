// Fills a month's open days the way a scheduler would finish it, for the checks that need a whole month: each day gets
// the first person who isn't off then and isn't post-call (#60). `draft` ({ day: person id }) is what's already picked.
// The rule is written out here on its own, so a mistake in the app's copy can't hide itself.
const ORDER = ['TC', 'SC', 'PD', 'MW', 'PC', 'JG']
const shift = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)

export async function fillMonth(db, monthIso, draft = {}) {
  const rows = async (sql, args) => (await db.query(sql, args)).rows
  const id = Object.fromEntries((await rows('select initials, id from people')).map((p) => [p.initials, p.id]))
  const has = Object.fromEntries((await rows('select day::text, person_id from assignments')).map((a) => [a.day, a.person_id]))
  Object.assign(has, draft)
  const filled = { ...draft }
  for (const { day } of await rows('select x::text as day from unnest(month_days($1)) x order by x', [monthIso])) {
    if (has[day]) continue
    const cant = new Set((await rows('select person_id from unavailable_days where day = $1', [day])).map((r) => r.person_id))
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
    const thanksgiving = '2027-11-25'
    if (weekday === 4 && day !== thanksgiving) for (const n of [1, 2, 3]) cant.add(has[shift(day, n)])
    const thursday = { 5: shift(day, -1), 6: shift(day, -2), 0: shift(day, -3) }[weekday]
    if (thursday && thursday !== thanksgiving) cant.add(has[thursday])
    has[day] = filled[day] = id[ORDER.find((p) => id[p] && !cant.has(id[p]))]
  }
  return filled
}
