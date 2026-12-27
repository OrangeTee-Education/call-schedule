// January 2027 as it was on the real schedule on Dec 26, 2026, for the practice copy (npm run practice) and the demo (#96).
// Everything else in it comes from supabase/migrations, which has only the holiday commitments for 2027.
// MW saves it the way a scheduler does in the app, so the rules check it, and History says so.
import { callAs } from '../tests/support/build-database.js'

const DAYS = `
  01-01 JG  01-02 JG  01-03 JG  01-04 MW  01-05 SC  01-06 PD  01-07 JG
  01-08 MW  01-09 MW  01-10 MW  01-11 SC  01-12 TC  01-13 PC  01-14 MW
  01-15 SC  01-16 SC  01-17 SC  01-18 SC  01-19 TC  01-20 JG  01-21 SC
  01-22 PC  01-23 PC  01-24 PC  01-25 PD  01-26 JG  01-27 TC  01-28 PC
  01-29 PD  01-30 PD  01-31 PD  02-04 PD`
export const JANUARY = Object.fromEntries([...DAYS.matchAll(/(\d\d-\d\d) ([A-Z]{2})/g)].map(([, day, who]) => [`2027-${day}`, who]))

export async function saveJanuary(db) { // callAs works inside a transaction, so begin one first
  const { rows } = await db.query('select initials, id, auth_user_id from people')
  const people = Object.fromEntries(rows.map((p) => [p.initials, p]))
  return callAs(db, people.MW.auth_user_id, 'save_month',
    { p_month: '2027-01-01', p_days: Object.fromEntries(Object.entries(JANUARY).map(([day, who]) => [day, people[who].id])) })
}
