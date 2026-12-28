// What the demo page has besides the starting schedule and January (#96): February finished, three vacations, a request
// that's waiting, a draft of March with 11 days open, and one day offered to two people. The days are made up.
// Each thing goes in the way a person does it in the app, so the rules check it and History has it. A check in
// tests/rules.test.js fails if February breaks a rule or takes a holiday sign-up from anyone.
import { callAs } from '../tests/support/build-database.js'
import { saveJanuary } from './practice-january.js'

export const DEMO_TODAY = '2027-01-11' // a Monday. Requests for March close on Feb 15, so they're still open

const days = (text) => Object.fromEntries([...text.matchAll(/(\d\d-\d\d) ([A-Z]{2})/g)].map(([, day, who]) => [`2027-${day}`, who]))
export const FEBRUARY = days(`
  02-01 TC  02-02 JG  02-03 MW  02-05 TC  02-06 TC  02-07 TC  02-08 SC
  02-09 PD  02-10 JG  02-11 TC  02-12 SC  02-13 SC  02-14 SC  02-15 SC
  02-16 PC  02-17 MW  02-18 SC  02-19 PC  02-20 PC  02-21 PC  02-22 MW
  02-23 JG  02-24 PD  02-25 PC  02-26 MW  02-27 MW  02-28 MW  03-04 MW`)
// Open: Tue Mar 9, which MW asked for, Wed Mar 10, and the packages of Fri Mar 19 and Fri Mar 26.
export const MARCH_DRAFT = days(`
  03-01 PD  03-02 TC  03-03 JG  03-05 PD  03-06 PD  03-07 PD  03-08 SC
  03-11 PD  03-12 SC  03-13 SC  03-14 SC  03-16 PC  03-17 TC  03-18 SC
  03-23 PD  03-24 TC  03-30 PC  03-31 SC`)
export const VACATIONS = [
  ['TC', ['2027-02-16', '2027-02-17', '2027-02-18', '2027-02-19']],
  ['JG', ['2027-02-18', '2027-02-19']],
  ['TC', ['2027-03-31', '2027-04-01']], // the weekend of Fri Mar 26 runs to Thu Apr 1, so TC can't take it
]

// `each` runs one thing someone does, inside a transaction. The demo gives each its own, so each has its own time and MW's
// request really comes before JG's. A check can run them all in one. Returns what saving the two months said.
export async function setUpDemo(db, each = (job) => job()) {
  const { rows } = await db.query('select initials, id, auth_user_id from people')
  const people = Object.fromEntries(rows.map((p) => [p.initials, p]))
  const as = (who, fn, args) => each(() => callAs(db, people[who].auth_user_id, fn, args))
  const ids = (month) => Object.fromEntries(Object.entries(month).map(([day, who]) => [day, people[who].id]))

  const january = await each(() => saveJanuary(db))
  for (const [who, off] of VACATIONS) {
    const id = await as(who, 'submit_request', { p_type: 'vacation', p_days: off })
    await as('PD', 'decide_request', { p_id: id, p_approve: true })
  }
  const february = await as('MW', 'save_month', { p_month: '2027-02-01', p_days: ids(FEBRUARY) })
  await as('MW', 'submit_request', { p_type: 'call', p_start: '2027-03-09' })
  await as('PC', 'save_draft', { p_month: '2027-03-01', p_days: ids(MARCH_DRAFT) })
  for (const who of ['SC', 'TC']) await as('JG', 'propose_swap', { p_to: people[who].id, p_give: ['2027-02-23'], p_take: [] })
  return { january, february }
}
