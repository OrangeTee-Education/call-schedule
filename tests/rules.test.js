// The scheduling rules, checked in the database, which is where they're enforced.
// Run with: npm run test:rules
// Each check starts from the 2026 schedule and the 2027 starting one, and undoes everything it did.
import { after, before, beforeEach, afterEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { transformWithEsbuild } from 'vite'
import { openDatabase, callAs } from './support/database.js'
import { fillMonth } from './support/fill.js'
import { JANUARY, saveJanuary } from '../scripts/practice-january.js'
import { DEMO_TODAY, FEBRUARY, MARCH_DRAFT, setUpDemo, VACATIONS } from '../scripts/practice-demo.js'
import { openSendEmail } from './support/send-email.js'
import { openCalendar } from './support/calendar.js'
import { blockedWeekendDays, dayCredit, dayList, daysDeadline, packageDays, scheduleMonth } from '../src/dates.js'
import { emailLook } from '../src/emailLook.js'
import { monthCounts, monthDays, waitingOn } from '../src/build.js'
import { postCallAfter, postCallDays } from '../src/postCall.js'
import { AREAS, RULES, exampleWeeks } from '../src/rules.js'
import { namesIn, pictureOf, saidIn, SCREENS, TASKS } from '../src/howTo.js'
import { cardsFor, cardsIn, dayTrail, historyCards } from '../src/history.js'
import { myLines, unseenChanges } from '../src/myRequests.js'
import { daysGivenUp } from '../src/timeOff.js'
import ICAL from 'ical.js' // a calendar reader that isn't ours, the one Thunderbird uses

let db, user, person
before(async () => {
  db = await openDatabase()
  const { rows } = await db.query('select initials, id, auth_user_id from public.people')
  user = Object.fromEntries(rows.map((r) => [r.initials, r.auth_user_id]))
  person = Object.fromEntries(rows.map((r) => [r.initials, r.id]))
})
after(() => db?.close())
beforeEach(() => db.exec('begin'))
afterEach(async () => { try { await nobodyOnCallWhileOff() } finally { await db.exec('rollback') } }) // true after every check

// ---------- What people do ----------
const as = (who, fn, args) => callAs(db, user[who], fn, args)
const covers = async (id) => (await rows('select days::text[] as days from requests where id = $1', [id]))[0].days
const request = (who, type, start, end) => as(who, 'submit_request', { p_type: type, p_start: start, ...(end && { p_end: end }) })
const approve = (who, id) => as(who, 'decide_request', { p_id: id, p_approve: true })
const deny = (who, id) => as(who, 'decide_request', { p_id: id, p_approve: false })
const overrule = (who, id, to) => as(who, 'overrule_request', { p_id: id, p_approve: to === 'approved' })
const withdraw = (who, id) => as(who, 'withdraw_request', { p_id: id })
const giveBack = (who, id, day) => as(who, 'give_back_day', { p_id: id, p_day: day }) // one vacation day (#40)
// Straight onto the schedule as confirmed days, without any checks: for setting up a check.
const confirmDays = (days) => Promise.all(Object.entries(days).map(([d, who]) => db.query("insert into assignments (day, person_id, source) values ($1, $2, 'confirmed') on conflict (day) do update set person_id = excluded.person_id, source = 'confirmed', updated_at = now()", [d, person[who]])))
// Save a month the way the calendar does (#32). `days` are the days changed ({ day: initials }); with `fill`, every
// other open day gets someone who isn't off or post-call then, the way a scheduler would finish the month.
async function saveMonth(who, month, days = {}, { fill = true } = {}) {
  const picked = Object.fromEntries(Object.entries(days).map(([d, w]) => [d, person[w]]))
  const draft = fill ? await fillMonth(db, `${month}-01`, picked) : picked
  return as(who, 'save_month', { p_month: `${month}-01`, p_days: draft })
}
const sent = async () => (await rows("select body->>'to' as to, body->>'subject' as subject, body->>'text' as text from net.sent order by id"))
const offer = (from, to, give, take = []) => as(from, 'propose_swap', { p_to: person[to], p_give: give, p_take: take })
const confirm = (who, id, giveUp) => as(who, 'respond_swap', { p_id: id, p_accept: true, ...(giveUp && { p_give_up: giveUp }) })
const swap = async (from, to, days) => confirm(to, await offer(from, to, days))
const give = (days) => Promise.all(Object.entries(days).map(([d, who]) => db.query("insert into assignments (day, person_id, source) values ($1, $2, 'confirmed') on conflict (day) do update set person_id = excluded.person_id", [d, person[who]])))
const itIs = (day) => db.query("select set_config('test.today', $1, true)", [day])

// ---------- What the schedule says ----------
const rows = async (sql, args) => (await db.query(sql, args)).rows
const onCall = async (day) => (await rows('select initials from assignments a join people p on p.id = person_id where day = $1', [day]))[0]?.initials ?? null
const daysOff = async (who, reason) => (await rows('select day::text from unavailable_days where person_id = $1 and reason = $2 order by day', [person[who], reason])).map((r) => r.day)
const counts = async (who) => (await rows("select weekdays::int, weekend_blocks::float as weekends, holidays::int, total::int from counts where initials = $1 and year = 2027 and scope = 'anticipated'", [who]))[0]
const nobodyOnCallWhileOff = async () => assert.equal((await rows('select 1 from assignments join unavailable_days using (day, person_id)')).length, 0)
const pkg = async (day, kind = 'call') => (await rows('select array(select unnest(package_days($1, $2))::text) as days', [day, kind]))[0].days
const notes = (id, who = 'PC') => as(who, 'approval_notes', { p_id: id })
const refused = (doing, message) => assert.rejects(doing, (e) => { assert.match(e.message, message); return true })

describe('Weekend and holiday packages', () => {
  test('a weekend is Fri–Sun plus the Monday before and the Thursday after, whichever day you click', async () => {
    const days = ['2027-04-19', '2027-04-23', '2027-04-24', '2027-04-25', '2027-04-29']
    for (const d of days.slice(1, 4)) assert.deepEqual(await pkg(d), days)
  })
  test('no call on a weekend covers just Fri–Sun', async () => assert.deepEqual(await pkg('2027-04-24', 'no_call'), ['2027-04-23', '2027-04-24', '2027-04-25']))
  test('a Tuesday is just that Tuesday', async () => assert.deepEqual(await pkg('2027-04-20'), ['2027-04-20']))
  test('Monday holiday (Labor Day): six days, with the Monday before and the holiday itself, whichever day you click (#45)', async () => {
    for (const d of ['2027-09-03', '2027-09-04', '2027-09-05', '2027-09-06']) {
      assert.deepEqual(await pkg(d), ['2027-08-30', '2027-09-03', '2027-09-04', '2027-09-05', '2027-09-06', '2027-09-09'])
    }
  })
  test('the same for all six Monday holidays of 2027, and no call still covers only Fri–Mon (#45)', async () => {
    const holidays = (await rows("select observed_date::text as d from holidays where rule = 'monday' and observed_date >= '2027-01-01' order by 1")).map((h) => h.d)
    assert.equal(holidays.length, 6)
    for (const h of holidays) {
      const [{ call, block }] = await rows('select array(select ($1::date + x)::text from unnest(array[-7, -3, -2, -1, 0, 3]) x) as call, array(select ($1::date + x)::text from unnest(array[-3, -2, -1, 0]) x) as block', [h])
      assert.deepEqual(await pkg(h), call); assert.deepEqual(await pkg(h, 'no_call'), block)
    }
  })
  test('someone who already has the Monday before a holiday weekend keeps it, and the other five days are approved (#45)', async () => {
    await db.exec("delete from assignments where day between '2027-08-30' and '2027-09-09'"); await confirmDays({ '2027-08-30': 'SC' })
    const id = await request('JG', 'call', '2027-09-06'); assert.equal((await covers(id)).length, 5); await approve('PC', id)
    assert.deepEqual([await onCall('2027-08-30'), await onCall('2027-09-03'), await onCall('2027-09-06'), await onCall('2027-09-09')], ['SC', 'JG', 'JG', 'JG'])
  })
  test('the weekend after a Monday holiday gets no Monday', async () =>
    assert.deepEqual(await pkg('2027-09-10'), ['2027-09-10', '2027-09-11', '2027-09-12', '2027-09-16']))
  test('Friday holiday (Juneteenth, observed): a normal package', async () =>
    assert.deepEqual(await pkg('2027-06-18'), ['2027-06-14', '2027-06-18', '2027-06-19', '2027-06-20', '2027-06-24']))
  test('Thanksgiving: the Monday before, Thursday, Fri–Sun and the next Thursday', async () =>
    assert.deepEqual(await pkg('2027-11-25'), ['2027-11-22', '2027-11-25', '2027-11-26', '2027-11-27', '2027-11-28', '2027-12-02']))
  test('Veterans Day: the Thursday only, and the weekend before it has no Thursday', async () => {
    assert.deepEqual(await pkg('2027-11-11'), ['2027-11-11'])
    assert.deepEqual(await pkg('2027-11-05'), ['2027-11-01', '2027-11-05', '2027-11-06', '2027-11-07'])
  })
})

describe('Requests and deadlines', () => {
  test('open through the 15th of the month before, closed on the 16th', async () => {
    await itIs('2027-03-15'); await request('JG', 'call', '2027-04-20')
    await itIs('2027-03-16'); await refused(request('JG', 'call', '2027-04-21'), /closed on Mar 15\. Arrange a swap/)
  })
  test('vacation has no deadline', async () => { await itIs('2027-04-05'); await request('JG', 'vacation', '2027-04-20', '2027-04-21') })
  test('one request per person per day', async () => {
    await request('JG', 'call', '2027-04-20')
    await refused(request('JG', 'no_call', '2027-04-20'), /already have a request that includes Tue Apr 20/)
    await request('SC', 'call', '2027-04-20')
  })
  test('approved call can be withdrawn before the deadline, and only swapped after it', async () => {
    const id = await request('JG', 'call', '2027-04-20'); await approve('PC', id)
    await itIs('2027-03-16'); await refused(withdraw('JG', id), /Arrange a swap instead/)
    await itIs('2027-03-15'); assert.equal(await withdraw('JG', id), 'withdrawal_pending')
    await approve('PC', id); assert.equal(await onCall('2027-04-20'), null)
  })
  test('the app and the database agree on the deadline of every day of 2027 and its whole package, on the 15th or another day (#70)', async () => {
    const holidays = Object.fromEntries((await rows('select observed_date::text as d, rule::text from holidays')).map((h) => [h.d, h]))
    for (const deadlineDay of [15, 8]) {
      await db.query('update settings set request_deadline_day = $1', [deadlineDay])
      const settings = Object.fromEntries((await rows('select * from settings')).map((x) => [x.year, x]))
      const year = await rows("select days::text[] as days, days_deadline(days)::text as closes from generate_series('2027-01-01'::date, '2027-12-31', interval '1 day') g, lateral (values (array[g::date]), (package_days(g::date, 'call')), (package_days(g::date, 'no_call'))) v (days)")
      assert.equal(year.length, 365 * 3)
      for (const { days, closes } of year) assert.equal(daysDeadline(days, { holidays, settings }), closes, `${days.join()}, closing on the ${deadlineDay}th`)
    }
  })
  test("you can't take back someone else's request", async () => refused(withdraw('SC', await request('JG', 'call', '2027-04-20')), /not found/))
})

describe("Weekends at a month's edge (#24)", () => {
  const APR_2 = ['2027-03-29', '2027-04-02', '2027-04-03', '2027-04-04', '2027-04-08']
  const APR_30 = ['2027-04-26', '2027-04-30', '2027-05-01', '2027-05-02', '2027-05-06']
  const [MONDAY, ...OTHER_DAYS] = APR_2

  test("a weekend crossing into another month follows its Friday's deadline, whichever day you click", async () => {
    await itIs('2027-03-16')
    for (const d of ['2027-04-30', '2027-05-01', '2027-05-02']) for (const type of ['call', 'no_call']) {
      await refused(request('JG', type, d), /the weekend of Fri Apr 30 closed on Mar 15\. Arrange a swap/)
    }
    await itIs('2027-03-15')
    assert.deepEqual(await covers(await request('JG', 'call', '2027-05-01')), APR_30)
    assert.deepEqual(await covers(await request('SC', 'no_call', '2027-05-01')), APR_30.slice(1, 4))
  })
  test("the Monday before stays open with its weekend, after the rest of its month has closed", async () => {
    await itIs('2027-03-15'); await refused(request('JG', 'call', '2027-03-30'), /March 2027 closed on Feb 15/)
    const id = await request('JG', 'call', '2027-04-02'); assert.deepEqual(await covers(id), APR_2)
    await approve('PC', id); assert.equal(await onCall(MONDAY), 'JG')
  })
  test('every weekend of 2027: the whole package the day it closes, and nothing the day after', async () => {
    for (const { f, closes, next } of await rows(`select f::date::text as f, d::text as closes, (d + 1)::text as next
        from generate_series(date '2027-02-05', '2027-12-31', '7 days') f, request_deadline(f::date) d`)) {
      for (const type of ['call', 'no_call']) {
        const whole = await pkg(f, type)
        for (const day of whole.filter((x) => x >= f).slice(0, 3)) { // Friday, Saturday, Sunday
          await db.exec('savepoint weekend')
          await itIs(closes)
          await db.query('delete from assignments where day >= $1', [closes]) // holiday sign-ups, so nobody holds a Monday (past days can't change)
          assert.deepEqual(await covers(await request('JG', type, day)), whole)
          await db.exec('rollback to savepoint weekend')
          await itIs(next); await refused(request('JG', type, day), /closed on/)
        }
      }
    }
  })
  test("the Monday before and the Thursday after follow their Friday's deadline too, for call and no call", async () => {
    await itIs('2027-03-15')
    assert.deepEqual(await covers(await request('JG', 'call', MONDAY)), APR_2)
    assert.deepEqual(await covers(await request('SC', 'no_call', '2027-05-06')), ['2027-05-06'])
    await itIs('2027-03-16')
    for (const [type, d] of [['call', '2027-05-06'], ['no_call', '2027-04-26']]) await refused(request('TC', type, d), /the weekend of Fri Apr 30 closed on Mar 15/)
    await refused(request('TC', 'call', '2027-04-20'), /April 2027 closed on Mar 15/) // a Tuesday keeps its own month's
  })
  test("a request can't be for part of a weekend, even sent around the website", async () => {
    await refused(request('JG', 'call', '2027-04-24', '2027-04-25'), /one day or one weekend at a time/)
    await refused(request('JG', 'no_call', '2027-04-22', '2027-04-23'), /one day or one weekend at a time/)
    assert.deepEqual(await covers(await request('JG', 'no_call', '2027-04-24', '2027-04-24')), ['2027-04-23', '2027-04-24', '2027-04-25'])
  })
  test('a Monday before that someone holds stays with them, and the rest is approved', async () => {
    await confirmDays({ [MONDAY]: 'SC' }); await itIs('2027-03-10')
    const id = await request('JG', 'call', '2027-04-03'); assert.deepEqual(await covers(id), OTHER_DAYS)
    await approve('PC', id); assert.equal(await onCall(MONDAY), 'SC')
    for (const d of OTHER_DAYS) assert.equal(await onCall(d), 'JG')
  })
  test('the same when the Monday is taken while the request waits, and on weekends inside one month', async () => {
    const weekend = await request('JG', 'call', '2027-04-23')
    await give({ '2027-04-19': 'SC' }) // entered while JG's request waits would be refused, so straight onto the schedule
    assert.equal((await covers(weekend)).length, 5)
    await approve('PC', weekend); assert.equal(await onCall('2027-04-19'), 'SC')
    assert.deepEqual(await covers(weekend), ['2027-04-23', '2027-04-24', '2027-04-25', '2027-04-29'])
  })
  test('a day off only matters on the days they would get', async () => {
    await approve('PC', await request('JG', 'no_call', MONDAY)); await confirmDays({ [MONDAY]: 'SC' })
    await approve('PC', await request('JG', 'call', '2027-04-02')); assert.equal(await onCall('2027-04-02'), 'JG')
  })
  test('the Thursday after works the same way (#35); a weekend day someone has is refused, or blocks approval if taken while waiting', async () => {
    await confirmDays({ '2027-04-08': 'SC' })
    const id = await request('JG', 'call', '2027-04-02'); assert.deepEqual(await covers(id), APR_2.slice(0, 4))
    await approve('PC', id); assert.deepEqual(await Promise.all(APR_2.map(onCall)), ['JG', 'JG', 'JG', 'JG', 'SC'])
    await confirmDays({ '2027-04-24': 'SC' }); await refused(request('TC', 'call', '2027-04-23'), /^SC already has Sat Apr 24\. A day someone already has can't be requested: ask them to swap instead\.$/)
    await db.query("delete from assignments where day = '2027-04-24'")
    const weekend = await request('TC', 'call', '2027-04-23')
    for (const [d, name] of [['2027-04-23', 'Fri Apr 23'], ['2027-04-24', 'Sat Apr 24'], ['2027-04-25', 'Sun Apr 25']]) {
      await db.exec('savepoint taken')
      await db.query("insert into assignments (day, person_id, source) values ($1, $2, 'confirmed')", [d, person.SC])
      await refused(approve('PC', weekend), new RegExp(`${name} is already held by SC`))
      await db.exec('rollback to savepoint taken')
    }
  })
  test('a waiting request for an early-April weekend holds up April, which is built with its Monday in March (#32)', async () => {
    const id = await request('JG', 'call', '2027-04-02')
    await refused(saveMonth('PC', '2027-04'), /JG: call Mon Mar 29, Fri Apr 2 – Sun Apr 4, Thu Apr 8$/m)
    await saveMonth('PC', '2027-03') // March doesn't include Mon Mar 29, so it isn't held up
    assert.equal(await onCall(MONDAY), null)
    await approve('PC', id); await saveMonth('PC', '2027-04'); assert.equal(await onCall(MONDAY), 'JG')
  })
  test("withdrawing follows the Friday's deadline too", async () => {
    const id = await request('JG', 'call', '2027-04-02'); await approve('PC', id)
    await itIs('2027-03-16'); await refused(withdraw('JG', id), /deadline for this call was Mar 15\. Arrange a swap/)
    await itIs('2027-03-15'); await withdraw('JG', id); await approve('PC', id)
    for (const d of APR_2) assert.equal(await onCall(d), null)
  })
  test('withdrawing leaves the days already on a finished schedule with that person', async () => {
    const id = await request('JG', 'call', '2027-04-02'); await approve('PC', id)
    await confirmDays({ [MONDAY]: 'JG' }); await itIs('2027-03-01'); await withdraw('JG', id); await approve('PC', id)
    assert.equal(await onCall(MONDAY), 'JG'); for (const d of OTHER_DAYS) assert.equal(await onCall(d), null)
    await swap('JG', 'SC', [MONDAY]); assert.equal(await onCall(MONDAY), 'SC')
  })
  test("the same for a Monday they already had, and there's nothing to withdraw once every day is finished", async () => {
    await confirmDays({ [MONDAY]: 'JG' })
    const id = await request('JG', 'call', '2027-04-02'); assert.deepEqual(await covers(id), APR_2); await approve('PC', id)
    await withdraw('JG', id); await deny('PC', id)
    await confirmDays(Object.fromEntries(OTHER_DAYS.map((d) => [d, 'JG'])))
    await refused(withdraw('JG', id), /already on the finished schedule\. Arrange a swap/)
  })
})

describe('Who decides', () => {
  test('PC, PD and MW can each decide any request but their own: call, no call and vacation (#44)', async () => {
    for (const by of ['PC', 'PD', 'MW']) for (const who of ['JG', 'PC', 'PD', 'MW']) for (const type of ['call', 'no_call', 'vacation']) {
      await db.exec('savepoint one')
      const id = await request(who, type, '2027-04-20')
      if (who === by) await refused(approve(by, id), /can't decide/)
      else assert.equal(await approve(by, id), 'approved', `${by} approving ${who}'s ${type}`)
      await db.exec('rollback to savepoint one')
    }
  })
  test('any scheduler can deny, and release or keep a withdrawal (#44)', async () => {
    assert.equal(await deny('PC', await request('JG', 'vacation', '2027-05-04')), 'denied')
    const id = await request('JG', 'vacation', '2027-05-05'); await approve('PC', id); await withdraw('JG', id)
    assert.equal(await approve('MW', id), 'withdrawn')
  })
  test('call takers decide nothing', async () => {
    const jg = await request('JG', 'call', '2027-04-20')
    for (const who of ['SC', 'JG', 'TC']) { await refused(approve(who, jg), /can't decide/); await refused(deny(who, jg), /can't decide/) }
  })
  test('any scheduler can build and save a month, PD included; call takers can\'t (#32)', async () => {
    for (const who of ['JG', 'SC', 'TC']) {
      await refused(saveMonth(who, '2027-03'), /Only a scheduler can save a month/)
      await refused(as(who, 'save_draft', { p_month: '2027-03-01', p_days: {} }), /Only a scheduler can build a month/)
    }
    await saveMonth('PC', '2027-03'); await saveMonth('PD', '2027-04'); await saveMonth('MW', '2027-05')
  })
  test("a day that's already someone's can't be requested (#35), and one taken while the request waits can't be approved", async () => {
    await confirmDays({ '2027-04-20': 'SC' })
    await refused(request('JG', 'call', '2027-04-20'), /SC already has Tue Apr 20\. A day someone already has can't be requested: ask them to swap instead/)
    const id = await request('JG', 'call', '2027-04-21'); await confirmDays({ '2027-04-21': 'SC' })
    await refused(approve('PC', id), /Wed Apr 21 is already held by SC/)
  })
})

describe('Nobody signs off their own requests (#28)', () => {
  test("MW can't approve MW's own request", async () => refused(approve('MW', await request('MW', 'call', '2027-04-20')), /can't decide/))
  test("MW can't approve, deny or release MW's own call, no call or vacation", async () => {
    for (const [type, day] of [['call', '2027-04-20'], ['no_call', '2027-04-21'], ['vacation', '2027-08-03']]) {
      const id = await request('MW', type, day)
      await refused(approve('MW', id), /can't decide/); await refused(deny('MW', id), /can't decide/)
      await approve('PD', id); await withdraw('MW', id)
      await refused(approve('MW', id), /can't decide/); await refused(deny('MW', id), /can't decide/)
    }
  })
  test("MW's own requests are decided by PC or PD, vacation included (#44)", async () => {
    const [call, noCall, vacation] = [await request('MW', 'call', '2027-04-20'), await request('MW', 'no_call', '2027-04-21'), await request('MW', 'vacation', '2027-08-03')]
    await approve('PC', call); await approve('PD', noCall); await approve('PC', vacation)
    assert.equal(await onCall('2027-04-20'), 'MW')
  })
  test("MW can still decide everyone else's, PC's and PD's included", async () => {
    for (const who of ['JG', 'PC', 'PD']) for (const type of ['call', 'no_call', 'vacation']) {
      await db.exec('savepoint one')
      assert.equal(await approve('MW', await request(who, type, '2027-04-20')), 'approved')
      await db.exec('rollback to savepoint one')
    }
  })
  test('nobody can overrule a decision on their own request', async () => {
    for (const [who, by] of [['MW', 'PC'], ['PD', 'PC'], ['PC', 'PD']]) {
      const [yes, no] = [await request(who, 'call', '2027-04-20'), await request(who, 'call', '2027-04-21')]
      await approve(by, yes); await deny(by, no)
      await refused(overrule(who, yes, 'denied'), /your own request|already made\. Ask the chair/); await refused(overrule(who, no, 'approved'), /your own request|already made\. Ask the chair/)
      await overrule(by === 'PD' ? 'PD' : who === 'PD' ? 'MW' : 'PD', yes, 'denied')
    }
  })
})

describe("Overruling a decision that's already made (#23)", () => {
  const decided = async (who, type, day, yes = true, by = 'PC', end) => { const id = await request(who, type, day, end); await (yes ? approve : deny)(by, id); return id }
  const status = async (id) => (await rows('select status from requests where id = $1', [id]))[0].status
  const WEEKEND = ['2027-04-19', '2027-04-23', '2027-04-24', '2027-04-25', '2027-04-29']

  test("PD can overrule PC's decision after it's made", async () => {
    const id = await decided('JG', 'call', '2027-04-20'); await overrule('PD', id, 'denied'); assert.equal(await onCall('2027-04-20'), null)
  })
  test("PD and MW can reverse PC's approval and PC's denial, of call and no call, and the days follow", async () => {
    for (const by of ['PD', 'MW']) {
      await db.exec('savepoint one')
      const [yes, no] = [await decided('JG', 'call', '2027-04-24'), await decided('SC', 'call', '2027-04-20', false)]
      assert.equal(await overrule(by, yes, 'denied'), 'denied'); for (const d of WEEKEND) assert.equal(await onCall(d), null)
      assert.equal(await overrule(by, no, 'approved'), 'approved'); assert.equal(await onCall('2027-04-20'), 'SC')
      const [off, notOff] = [await decided('TC', 'no_call', '2027-04-21'), await decided('TC', 'no_call', '2027-04-22', false)]
      await overrule(by, off, 'denied'); await overrule(by, notOff, 'approved')
      assert.deepEqual(await daysOff('TC', 'no_call'), ['2027-04-22'])
      await db.exec('rollback to savepoint one')
    }
  })
  test('the counts follow straight away', async () => {
    const before = await counts('JG'); const id = await decided('JG', 'call', '2027-04-24')
    assert.equal((await counts('JG')).total, before.total + 5)
    await overrule('PD', id, 'denied'); assert.deepEqual(await counts('JG'), before)
    await overrule('PD', id, 'approved'); assert.equal((await counts('JG')).total, before.total + 5)
  })
  test("PD's decisions are final; MW can overrule PC and change MW's own, and PD can overrule MW", async () => {
    for (const yes of [true, false]) {
      const id = await decided('JG', 'call', yes ? '2027-04-20' : '2027-04-21', yes, 'PD')
      await refused(overrule('MW', id, yes ? 'denied' : 'approved'), /The chair made this decision, and the chair's decision is final/)
      await overrule('PD', id, yes ? 'denied' : 'approved') // PD can change PD's own mind
    }
    const mw = await decided('SC', 'call', '2027-04-22', true, 'MW')
    await overrule('MW', mw, 'denied'); await overrule('PD', mw, 'approved'); await refused(overrule('MW', mw, 'denied'), /final/)
  })
  test("PC and call takers can't overrule, not even PC's own decision", async () => {
    const [yes, no] = [await decided('JG', 'call', '2027-04-20'), await decided('JG', 'call', '2027-04-21', false)]
    for (const who of ['PC', 'SC', 'JG']) { await refused(overrule(who, yes, 'denied'), /You can't change a decision that's already made\. Ask the chair\./); await refused(overrule(who, no, 'approved'), /You can't change a decision that's already made\. Ask the chair\./) }
  })
  test('an approved vacation is not overruled as a whole: its days are taken back instead (#54)', async () => {
    const id = await decided('JG', 'vacation', '2027-04-12', true, 'MW', '2027-04-16')
    for (const who of ['PD', 'MW']) await refused(overrule(who, id, 'denied'), /taken back day by day/)
    await withdraw('JG', id); for (const who of ['PD', 'MW']) await refused(overrule(who, id, 'denied'), /JG asked to give this vacation back/)
    await approve('PD', id); assert.deepEqual(await daysOff('JG', 'vacation'), [])
  })
  test('a denied vacation can be approved after all: by PD, and by MW unless PD denied it', async () => {
    const pd = await decided('JG', 'vacation', '2027-04-12', false, 'PD', '2027-04-16')
    await refused(overrule('MW', pd, 'approved'), /final/); await overrule('PD', pd, 'approved')
    assert.equal((await daysOff('JG', 'blackout')).length, 5)
    const pds = await decided('PD', 'vacation', '2027-08-03', false, 'PC'); await overrule('MW', pds, 'approved'); assert.deepEqual(await daysOff('PD', 'vacation'), ['2027-08-03'])
  })
  test('Approve and Deny never overrule, so a page that is out of date is safe', async () => {
    const id = await decided('JG', 'call', '2027-04-20')
    for (const who of ['PD', 'MW']) { await refused(deny(who, id), /already been decided/); await refused(approve(who, id), /already been decided/) }
    await refused(overrule('PD', id, 'approved'), /changed since you opened it/)
    await overrule('PD', id, 'denied'); await refused(overrule('MW', id, 'denied'), /final/); await refused(overrule('PD', id, 'denied'), /changed since/)
    await refused(overrule('PD', await request('SC', 'call', '2027-04-21'), 'approved'), /changed since/) // still waiting
    const taken = await decided('TC', 'no_call', '2027-04-22'); await withdraw('TC', taken); await approve('PC', taken)
    await refused(overrule('PD', taken, 'approved'), /changed since/) // a finished withdrawal stays final
  })
  test('days on a finished schedule and days swapped to someone else stay put', async () => {
    const id = await decided('JG', 'call', '2027-04-24')
    await swap('JG', 'SC', ['2027-04-24']); await confirmDays({ '2027-04-19': 'JG' })
    await overrule('PD', id, 'denied')
    assert.deepEqual(await Promise.all(WEEKEND.map(onCall)), ['JG', null, 'SC', null, null])
  })
  test('with nothing left to open up, the approval stands and it says why', async () => {
    const id = await decided('JG', 'call', '2027-04-20'); await confirmDays({ '2027-04-20': 'JG' })
    await refused(overrule('PD', id, 'denied'), /no days left to open up/); assert.equal(await status(id), 'approved')
  })
  test('undoing a request leaves the days they already had, whether overruled or withdrawn', async () => {
    const monday = await decided('SC', 'call', '2027-04-20'); await confirmDays({ '2027-04-19': 'SC' }); await swap('SC', 'JG', ['2027-04-19', '2027-04-20'])
    const id = await decided('JG', 'call', '2027-04-24')
    await overrule('PD', id, 'denied'); assert.deepEqual(await Promise.all(WEEKEND.map(onCall)), ['JG', null, null, null, null])
    await overrule('PD', id, 'approved'); assert.equal(await onCall('2027-04-24'), 'JG')
    await withdraw('JG', id); await approve('PC', id)
    assert.deepEqual(await Promise.all(WEEKEND.map(onCall)), ['JG', null, null, null, null])
    await refused(overrule('PD', monday, 'denied'), /no days left/) // SC's old request can't take it from JG
    const signedUp = await decided('TC', 'call', '2027-05-29'); await withdraw('TC', signedUp); await approve('PC', signedUp)
    assert.equal(await onCall('2027-05-31'), 'TC')
  })
  test("what's past is past: only today and later open up, and a denial can't be reversed once a day has passed", async () => {
    const [yes, no, off] = [await decided('JG', 'call', '2027-04-24'), await decided('SC', 'call', '2027-04-20', false), await decided('TC', 'no_call', '2027-04-24')]
    await itIs('2027-04-21'); await refused(overrule('PD', no, 'approved'), /Tue Apr 20 already passed/)
    await itIs('2027-04-24'); await overrule('PD', yes, 'denied'); await overrule('PD', off, 'denied')
    assert.deepEqual(await Promise.all(WEEKEND.map(onCall)), ['JG', 'JG', null, null, null])
    assert.deepEqual(await daysOff('TC', 'no_call'), ['2027-04-23'])
    await itIs('2027-04-20'); const today = await decided('SC', 'no_call', '2027-06-01', false); await itIs('2027-06-01'); await overrule('PD', today, 'approved')
  })
  test('works after the deadline', async () => {
    const [yes, no] = [await decided('JG', 'call', '2027-04-20'), await decided('JG', 'call', '2027-04-21', false)]
    await itIs('2027-04-01'); await overrule('PD', yes, 'denied'); await overrule('PD', no, 'approved'); assert.equal(await onCall('2027-04-21'), 'JG')
  })
  test("reversing a denial runs the normal checks: days off, swap first, a day someone has, and a Monday someone keeps", async () => {
    const call = await decided('JG', 'call', '2027-04-14', false); const vacation = await decided('JG', 'vacation', '2027-04-12', true, 'PD', '2027-04-16')
    await refused(overrule('PD', call, 'approved'), /JG has another request that includes Wed Apr 14/); await withdraw('JG', vacation); await approve('PD', vacation)
    const off = await decided('SC', 'no_call', '2027-04-21', false); const tc = await decided('TC', 'call', '2027-04-28', false)
    await confirmDays({ '2027-04-21': 'SC', '2027-04-28': 'SC' })
    await refused(overrule('PD', off, 'approved'), /SC is on call Wed Apr 21\. They have to swap/)
    await refused(overrule('PD', tc, 'approved'), /Wed Apr 28 is already held by SC/)
    const weekend = await decided('JG', 'call', '2027-04-24', false); await confirmDays({ '2027-04-19': 'SC' })
    await overrule('PD', weekend, 'approved'); assert.deepEqual(await Promise.all(WEEKEND.map(onCall)), ['SC', 'JG', 'JG', 'JG', 'JG'])
  })
  test("a denial can't be reversed once they've asked again for the same days", async () => {
    const id = await decided('JG', 'call', '2027-04-20', false); const again = await request('JG', 'no_call', '2027-04-20')
    await refused(overrule('PD', id, 'approved'), /JG has another request that includes Tue Apr 20/)
    await withdraw('JG', again); await overrule('PD', id, 'approved')
    const short = await decided('SC', 'vacation', '2027-08-03', false, 'PD'); await request('SC', 'vacation', '2027-08-02', '2027-08-05')
    await refused(overrule('PD', short, 'approved'), /SC has another request/)
  })
  test('it never leaves a request waiting, so a month can still be entered', async () => {
    const id = await decided('JG', 'call', '2027-04-20'); await overrule('PD', id, 'denied'); await confirmDays({ '2027-04-20': 'SC' })
  })
  test('the log shows who changed what, and when', async () => {
    const id = await decided('JG', 'call', '2027-04-20'); await overrule('PD', id, 'denied'); await overrule('PD', id, 'approved')
    assert.deepEqual(await rows("select actor, old_row->>'status' as was, new_row->>'status' as now, at is not null as dated from audit_log where table_name = 'requests' and action = 'UPDATE' and row_key = $1 order by id", [id]),
      [[user.PC, 'pending', 'approved'], [user.PD, 'approved', 'denied'], [user.PD, 'denied', 'approved']].map(([actor, was, now]) => ({ actor, was, now, dated: true })))
    assert.deepEqual(await rows("select actor, old_row->>'day' as day from audit_log where table_name = 'assignments' and action = 'DELETE'"), [{ actor: user.PD, day: '2027-04-20' }])
  })
})

describe('Weekends blocked by vacation (#40)', () => {
  const blockedBy = async (start, end) => { await approve('PD', await request('JG', 'vacation', start, end)); return daysOff('JG', 'blackout') }
  test('a full week blocks the Fri–Sun before and the Sat–Sun after', async () =>
    assert.deepEqual(await blockedBy('2027-04-12', '2027-04-16'), ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-17', '2027-04-18']))
  test('two weeks in a row cover three weekends', async () =>
    assert.deepEqual(await blockedBy('2027-04-12', '2027-04-23'), ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-24', '2027-04-25']))
  test('a Monday blocks the Fri–Sun before, a Friday the Sat–Sun after, and other days nothing', async () => {
    for (const [a, b, blocked] of [
      ['2027-04-12', '2027-04-15', ['2027-04-09', '2027-04-10', '2027-04-11']], ['2027-04-12', '2027-04-12', ['2027-04-09', '2027-04-10', '2027-04-11']],
      ['2027-04-14', '2027-04-16', ['2027-04-17', '2027-04-18']], ['2027-04-16', '2027-04-16', ['2027-04-17', '2027-04-18']],
      ['2027-04-13', '2027-04-15', []], ['2027-04-17', '2027-04-18', []], ['2027-04-16', '2027-04-19', []],
    ]) {
      await db.exec('savepoint one'); assert.deepEqual(await blockedBy(a, b), blocked, `${a} to ${b}`); await db.exec('rollback to savepoint one')
    }
  })
  test("holidays don't extend it: Tue–Fri after a Monday holiday, Mon–Thu before a Friday one, the Wednesday before Thanksgiving", async () => {
    await db.query("delete from assignments where day >= '2027-01-01'") // the holiday weekends are signed up for
    assert.deepEqual(await blockedBy('2027-07-06', '2027-07-09'), ['2027-07-10', '2027-07-11'])
    await approve('PD', await request('SC', 'vacation', '2027-06-14', '2027-06-17')); assert.deepEqual(await daysOff('SC', 'blackout'), ['2027-06-11', '2027-06-12', '2027-06-13'])
    await approve('PD', await request('TC', 'vacation', '2027-11-24')); assert.deepEqual(await daysOff('TC', 'blackout'), [])
  })
  test('the app and the database agree, for 200 made-up lists of days', async () => {
    let seed = 7; const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let i = 0; i < 200; i++) {
      const days = Array.from({ length: 28 }, (_, k) => new Date(Date.UTC(2027, 10, 8 + k)).toISOString().slice(0, 10)).filter(() => next() < 0.45)
      const [{ x }] = await rows('select blocked_weekend_days($1::date[])::text[] as x', [days])
      assert.deepEqual(blockedWeekendDays(days), x, days.join())
    }
  })
})

describe('No call on a day off (#22)', () => {
  const vacation = async (who = 'JG') => { const id = await request(who, 'vacation', '2027-04-12', '2027-04-16'); await approve('PD', id); return id }

  test('saving a month refuses vacation, a blocked weekend and no call, names each day, and saves nothing', async () => {
    await vacation(); await approve('PC', await request('JG', 'no_call', '2027-04-24'))
    await refused(saveMonth('PC', '2027-04', { '2027-04-13': 'SC', '2027-04-14': 'JG', '2027-04-17': 'JG', '2027-04-24': 'JG' }),
      /Nothing was saved[\s\S]*JG is on vacation Wed Apr 14; off for the weekend around a vacation Sat Apr 17; approved for no call Sat Apr 24/)
    assert.equal(await onCall('2027-04-13'), null)
    await saveMonth('PC', '2027-04', { '2027-04-14': 'SC', '2027-04-17': 'SC' })
  })
  test('saving a month still refuses it, MW and PD included (approving a request is a note instead: #48)', async () => {
    await vacation()
    for (const who of ['MW', 'PD']) await refused(saveMonth(who, '2027-04', { '2027-04-14': 'JG' }), /JG is on vacation/)
  })
  test('swap first, then ask: no vacation or no call while you are on call in it', async () => {
    await confirmDays({ '2027-04-14': 'JG', '2027-04-10': 'JG' })
    await refused(vacation(), /You're on call Wed Apr 14\. Swap that call with someone first/)
    await offer('JG', 'SC', ['2027-04-14']); await refused(vacation(), /You're on call Wed Apr 14/) // an offer isn't enough
    await swap('JG', 'SC', ['2027-04-14'])
    await refused(request('JG', 'no_call', '2027-04-09'), /You're on call Sat Apr 10/)
    await vacation() // call in a weekend next to it is kept, with a note (#40)
  })
  test('approval checks again, in case they took a call while the request was waiting', async () => {
    await confirmDays({ '2027-04-14': 'SC', '2027-04-10': 'SC' })
    const id = await request('JG', 'vacation', '2027-04-12', '2027-04-16')
    await swap('SC', 'JG', ['2027-04-14']); await refused(approve('PD', id), /JG is on call Wed Apr 14/)
    await swap('JG', 'SC', ['2027-04-14']); await swap('SC', 'JG', ['2027-04-10']); assert.equal(await approve('PD', id), 'approved')
  })
})

describe('Waiting requests come first (#22)', () => {
  test("a month can't be saved while a request that touches it is waiting, and the message lists each one", async () => {
    const vac = await request('JG', 'vacation', '2027-04-12', '2027-04-16')
    const call = await request('PC', 'call', '2027-04-28')
    await refused(saveMonth('PC', '2027-04'), /JG: vacation Mon Apr 12 – Fri Apr 16\n• PC: call Wed Apr 28$/m)
    assert.equal(await onCall('2027-04-20'), null) // nothing was saved
    const may = await request('SC', 'vacation', '2027-05-03', '2027-05-07') // blocks the Apr 30 weekend, which is April's
    await deny('PD', vac); await deny('PD', call)
    await refused(saveMonth('MW', '2027-04'), /SC: vacation Mon May 3 – Fri May 7$/m)
    await saveMonth('PC', '2027-03') // a month it doesn't touch
    await deny('PD', may); await saveMonth('PC', '2027-04')
  })
  test('a withdrawal nobody has answered counts as waiting', async () => {
    const id = await request('JG', 'no_call', '2027-04-20'); await approve('PC', id); await withdraw('JG', id)
    await refused(saveMonth('PC', '2027-04', { '2027-04-20': 'SC' }), /JG: withdraw no call Tue Apr 20$/m)
    await approve('PC', id); await saveMonth('PC', '2027-04', { '2027-04-20': 'JG' })
  })
})

describe('Swaps', () => {
  test('only take effect when the other person confirms', async () => {
    await confirmDays({ '2027-04-20': 'JG' })
    const id = await offer('JG', 'SC', ['2027-04-20']); assert.equal(await onCall('2027-04-20'), 'JG')
    await refused(confirm('TC', id), /not found/)
    await confirm('SC', id); assert.equal(await onCall('2027-04-20'), 'SC')
    await refused(offer('JG', 'TC', ['2027-04-20']), /only give away days you are on call/)
  })
  test('onto a day off: they have to agree to give it up, then only that day comes off, and it is logged', async () => {
    await confirmDays({ '2027-04-14': 'SC', '2027-04-10': 'SC' })
    await approve('PD', await request('JG', 'vacation', '2027-04-12', '2027-04-16'))
    const id = await offer('SC', 'JG', ['2027-04-14'])
    await refused(confirm('JG', id), /You're on vacation Wed Apr 14/)
    await refused(confirm('JG', id, ['2027-04-15']), /You're on vacation Wed Apr 14/)
    await confirm('JG', id, ['2027-04-14']); assert.equal(await onCall('2027-04-14'), 'JG')
    assert.deepEqual(await daysOff('JG', 'vacation'), ['2027-04-12', '2027-04-13', '2027-04-15', '2027-04-16'])
    assert.deepEqual(await daysOff('JG', 'blackout'), ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-17', '2027-04-18']) // the Monday and Friday are still off, so both weekends stay blocked (#40)
    assert.deepEqual(await rows("select actor, old_row->>'day' as day from audit_log where table_name = 'unavailable_days' and action = 'DELETE' and old_row->>'reason' = 'vacation'"), [{ actor: user.JG, day: '2027-04-14' }])
    await refused(swap('SC', 'JG', ['2027-04-10']), /off for the weekend around a vacation Sat Apr 10/) // so that one takes agreeing to as well
  })
})

describe('A Monday or Thursday brings its weekend', () => {
  const APR_23 = ['2027-04-19', '2027-04-23', '2027-04-24', '2027-04-25', '2027-04-29']
  const LABOR_DAY = ['2027-08-30', '2027-09-03', '2027-09-04', '2027-09-05', '2027-09-06', '2027-09-09']
  const THANKSGIVING = ['2027-11-22', '2027-11-25', '2027-11-26', '2027-11-27', '2027-11-28', '2027-12-02']

  test('call on the Monday before or the Thursday after asks for the whole package', async () => {
    assert.deepEqual(await covers(await request('JG', 'call', '2027-04-19')), APR_23)
    assert.deepEqual(await covers(await request('SC', 'call', '2027-04-29')), APR_23)
  })
  test('the same around holidays: a Monday holiday, Thanksgiving, and the weekends after them', async () => {
    for (const d of ['2027-08-30', '2027-09-09']) assert.deepEqual(await pkg(d), LABOR_DAY, d)
    for (const d of ['2027-11-22', '2027-12-02']) assert.deepEqual(await pkg(d), THANKSGIVING, d)
    assert.deepEqual(await pkg('2027-09-16'), ['2027-09-10', '2027-09-11', '2027-09-12', '2027-09-16']) // no Monday before: Sep 6 is Labor Day's
    assert.deepEqual(await pkg('2027-11-29'), ['2027-11-29', '2027-12-03', '2027-12-04', '2027-12-05', '2027-12-09'])
  })
  test('a Tuesday, a Wednesday and Veterans Day are still just that day; the Monday of Veterans week brings its weekend', async () => {
    for (const d of ['2027-04-20', '2027-04-21', '2027-11-11']) assert.deepEqual(await pkg(d), [d])
    assert.deepEqual(await pkg('2027-11-08'), ['2027-11-08', '2027-11-12', '2027-11-13', '2027-11-14', '2027-11-18'])
  })
  test('no call on a Monday or Thursday is just that day', async () => {
    assert.deepEqual(await covers(await request('JG', 'no_call', '2027-04-19')), ['2027-04-19'])
    assert.deepEqual(await covers(await request('JG', 'no_call', '2027-04-29')), ['2027-04-29'])
  })
  test('if someone else already has the Fri–Sun, the Monday or Thursday is just that day, with a note for the scheduler', async () => {
    await confirmDays({ '2027-04-23': 'SC', '2027-04-24': 'SC', '2027-04-25': 'SC' })
    const id = await request('JG', 'call', '2027-04-19'); assert.deepEqual(await covers(id), ['2027-04-19'])
    assert.deepEqual(await as('JG', 'request_covers', { p_type: 'call', p_start: '2027-04-29' }), ['2027-04-29'])
    assert.deepEqual(await notes(id), [{ rule: 'Weekend package', level: 'note', note: 'Mon Apr 19 goes with the weekend of Fri Apr 23, which SC has' }])
    await approve('PC', id); assert.equal(await onCall('2027-04-19'), 'JG')
  })
})

describe("Blocked weekends come from all of a person's vacation days together (#27)", () => {
  const WEEK = ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-17', '2027-04-18']
  const vacation = async (a, b, who = 'JG') => { const id = await request(who, 'vacation', a, b); await approve('PD', id); return id }

  test('a full week entered as two requests blocks the weekend before and the weekend after', async () => {
    await vacation('2027-04-12', '2027-04-14'); assert.deepEqual(await daysOff('JG', 'blackout'), WEEK.slice(0, 3))
    await vacation('2027-04-15', '2027-04-16'); assert.deepEqual(await daysOff('JG', 'blackout'), WEEK)
  })
  test('so does a week extended by an overlapping request, which saves only the new days (#40)', async () => {
    await vacation('2027-04-12', '2027-04-14'); const more = await vacation('2027-04-12', '2027-04-16')
    assert.deepEqual(await covers(more), ['2027-04-15', '2027-04-16']); assert.deepEqual(await daysOff('JG', 'blackout'), WEEK)
    assert.equal((await rows("select day from unavailable_days where reason = 'vacation' group by day having count(*) > 1")).length, 0)
  })
  test('giving back part of the week opens only the weekend next to a day given back (#40)', async () => {
    const part = await vacation('2027-04-12', '2027-04-14'); await vacation('2027-04-15', '2027-04-16')
    await withdraw('JG', part); await approve('PD', part); assert.deepEqual(await daysOff('JG', 'blackout'), WEEK.slice(3))
  })
  test('the same for a call taken in that week in a swap: a Wednesday opens nothing, the Monday opens the weekend before (#40)', async () => {
    await confirmDays({ '2027-04-14': 'SC', '2027-04-12': 'SC' }); await vacation('2027-04-12', '2027-04-16')
    await confirm('JG', await offer('SC', 'JG', ['2027-04-14']), ['2027-04-14']); assert.deepEqual(await daysOff('JG', 'blackout'), WEEK)
    await confirm('JG', await offer('SC', 'JG', ['2027-04-12']), ['2027-04-12']); assert.deepEqual(await daysOff('JG', 'blackout'), WEEK.slice(3))
  })
  test("a call request on someone's vacation day can't be approved while the vacation stands: one request per day (#48)", async () => {
    const call = await request('JG', 'call', '2027-04-14'); await deny('PC', call); await vacation('2027-04-12', '2027-04-16')
    assert.deepEqual(await notes(call, 'PD'), [
      { rule: 'One request per day', level: 'block', note: 'JG has another request that includes Wed Apr 14' },
      { rule: 'Day off', level: 'note', note: "JG is on vacation Wed Apr 14. Approving puts JG on call then, and only that day comes off JG's time off" }])
    const monday = await request('SC', 'call', '2027-04-12'); await deny('PC', monday); await vacation('2027-04-12', '2027-04-12', 'SC')
    assert.match((await notes(monday, 'PD')).at(-1).note, /That also opens Fri Apr 9 – Sun Apr 11, because the vacation day next to it comes off$/)
    await refused(overrule('PD', call, 'approved'), /JG has another request that includes Wed Apr 14/)
    assert.deepEqual(await daysOff('JG', 'blackout'), WEEK)
  })
  test('a call taken in a blocked weekend stays, and that day is blocked again once it is swapped away', async () => {
    await confirmDays({ '2027-04-10': 'SC' }); await vacation('2027-04-12', '2027-04-16')
    await confirm('JG', await offer('SC', 'JG', ['2027-04-10']), ['2027-04-10'])
    assert.deepEqual(await daysOff('JG', 'blackout'), WEEK.filter((d) => d !== '2027-04-10'))
    await swap('JG', 'SC', ['2027-04-10']); assert.deepEqual(await daysOff('JG', 'blackout'), WEEK)
  })
  test('blocked days that have passed stay as they were', async () => {
    const week = await vacation('2027-05-03', '2027-05-07', 'SC')
    await itIs('2027-05-05'); await withdraw('SC', week); await approve('PD', week)
    assert.deepEqual(await daysOff('SC', 'vacation'), ['2027-05-03', '2027-05-04'])
    assert.deepEqual(await daysOff('SC', 'blackout'), ['2027-04-30', '2027-05-01', '2027-05-02'])
  })
})

describe('A scheduler takes back an approved vacation (#54)', () => {
  const WEEK = ['2027-04-12', '2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16']
  const [MON, TUE, WED, THU, FRI] = WEEK
  const BEFORE = ['2027-04-09', '2027-04-10', '2027-04-11']; const AFTER = ['2027-04-17', '2027-04-18']
  const vacation = async (a, b, who = 'JG', by = 'PD') => { const id = await request(who, 'vacation', a, b); await approve(by, id); return id }
  const takeBack = (by, who, days, note) => as(by, 'take_back_vacation', { p_person: person[who], p_days: days, ...(note && { p_note: note }) })
  const putBack = (by, who, days) => as(by, 'put_back_vacation', { p_person: person[who], p_days: days })
  const all = async (who = 'JG') => rows(`select status::text, days::text[] as days, (select initials from people where id = decided_by) as approved,
    (select initials from people where id = taken_back_by) as took, taken_back_note as note from requests where person_id = $1 order by days`, [person[who]])
  const mail = async (doing) => { const n = (await sent()).length; const result = await doing(); return { result, mail: (await sent()).slice(n) } }

  test('any scheduler can, from anyone but themselves, PD included; call takers and the person cannot', async () => {
    for (const by of ['PC', 'PD', 'MW']) {
      await db.exec('savepoint one'); await vacation(MON, FRI, 'JG', 'MW'); await takeBack(by, 'JG', [WED])
      assert.deepEqual(await daysOff('JG', 'vacation'), WEEK.filter((d) => d !== WED), by); await db.exec('rollback to savepoint one')
    }
    await vacation(MON, FRI, 'PD', 'PC'); await takeBack('PC', 'PD', [WED]); assert.equal((await daysOff('PD', 'vacation')).length, 4)
    await refused(takeBack('PD', 'PD', [THU]), /can't take back your own vacation\. Give the days back instead/)
    for (const by of ['SC', 'TC']) await refused(takeBack(by, 'PD', [THU]), /Only a scheduler can take back a vacation/)
    await refused(as(null, 'take_back_vacation', { p_person: person.PD, p_days: [THU] }), /permission denied|Only a scheduler/)
  })
  test('only the days chosen come off, as a request of their own that says who approved it and who took it back', async () => {
    await vacation(MON, FRI, 'JG', 'MW'); await takeBack('PC', 'JG', [THU, TUE, TUE], ' Short that week ')
    assert.deepEqual(await all(), [{ status: 'approved', days: [MON, WED, FRI], approved: 'MW', took: null, note: null },
      { status: 'taken_back', days: [TUE, THU], approved: 'MW', took: 'PC', note: 'Short that week' }])
    assert.equal(await onCall(TUE), null, 'nobody is put on call')
    await request('JG', 'call', TUE) // free again
    await takeBack('PC', 'JG', [MON, WED, FRI]); assert.deepEqual(await daysOff('JG', 'vacation'), []); assert.deepEqual(await daysOff('JG', 'blackout'), [])
  })
  test('a weekend opens only with the Monday or Friday next to it, and the answer says which', async () => {
    await vacation(MON, FRI); assert.deepEqual((await takeBack('PD', 'JG', [WED])).opens, []); assert.deepEqual(await daysOff('JG', 'blackout'), [...BEFORE, ...AFTER])
    assert.deepEqual((await takeBack('PD', 'JG', [FRI])).opens, AFTER); assert.deepEqual(await daysOff('JG', 'blackout'), BEFORE)
    assert.deepEqual((await takeBack('PD', 'JG', [MON])).opens, BEFORE); assert.deepEqual(await daysOff('JG', 'blackout'), [])
  })
  test('today can be taken back, a day that has passed cannot, and days already gone stay as they were', async () => {
    await vacation(MON, FRI); await itIs(WED); await refused(takeBack('PD', 'JG', [TUE, WED]), /Tue Apr 13 already passed, so it can't be taken back/)
    await takeBack('PD', 'JG', [WED, THU, FRI]); assert.deepEqual(await daysOff('JG', 'vacation'), [MON, TUE])
    assert.deepEqual((await all()).map((r) => [r.status, r.days]), [['approved', [MON, TUE]], ['taken_back', [WED, THU, FRI]]])
  })
  test('only approved vacation days: not one still waiting, not another day, not one they asked to give back', async () => {
    const id = await request('JG', 'vacation', MON, FRI); await refused(takeBack('PC', 'JG', [MON]), /isn't part of an approved vacation of JG's/); await approve('PD', id)
    await refused(takeBack('PC', 'JG', [FRI, '2027-04-20']), /Tue Apr 20 isn't part of an approved vacation/); await refused(takeBack('PC', 'JG', []), /Choose at least one day/)
    await giveBack('JG', id, TUE); await refused(takeBack('PC', 'JG', [TUE, WED]), /JG already asked to give back Tue Apr 13\. Open that request/)
    assert.deepEqual(await daysOff('JG', 'vacation'), WEEK, 'nothing changed')
  })
  test("PD's decisions are final: once PD puts a day back, only PD can take it; when PD takes one, only PD can put it back", async () => {
    await vacation(MON, FRI, 'JG', 'PD'); await takeBack('PC', 'JG', [WED, THU]); await putBack('PD', 'JG', [WED, THU])
    for (const by of ['PC', 'MW']) await refused(takeBack(by, 'JG', [TUE, WED]), /The chair put back Wed Apr 14, and the chair's decision is final/)
    await takeBack('PC', 'JG', [TUE]) // a day PD hasn't put back is still open to them
    await giveBack('JG', (await rows('select id from requests where $1::date = any (days)', [WED]))[0].id, THU)
    await deny('PC', (await rows('select id from requests where $1::date = any (days)', [THU]))[0].id)
    await refused(takeBack('MW', 'JG', [THU]), /The chair put back Thu Apr 15/) // still so after asking to give part of it back
    await takeBack('PD', 'JG', [WED]); for (const by of ['PC', 'MW']) await refused(putBack(by, 'JG', [WED]), /The chair took back Wed Apr 14, and the chair's decision is final/)
    await putBack('PD', 'JG', [WED]); assert.ok((await daysOff('JG', 'vacation')).includes(WED))
  })
  test('putting back: some or all of the days, by any scheduler, and the weekends follow', async () => {
    await vacation(MON, FRI, 'JG', 'PD'); await takeBack('PC', 'JG', WEEK); assert.deepEqual((await putBack('MW', 'JG', [FRI])).blocks, AFTER)
    assert.deepEqual(await daysOff('JG', 'vacation'), [FRI]); assert.deepEqual(await daysOff('JG', 'blackout'), AFTER)
    assert.deepEqual((await all()).map((r) => [r.status, r.days, r.approved, r.took]), [['taken_back', WEEK.slice(0, 4), 'PD', 'PC'], ['approved', [FRI], 'PD', null]])
    await refused(putBack('MW', 'JG', [FRI]), /JG has another request that includes Fri Apr 16/)
    await putBack('PC', 'JG', WEEK.slice(0, 4)); assert.deepEqual(await daysOff('JG', 'vacation'), WEEK); assert.deepEqual(await daysOff('JG', 'blackout'), [...BEFORE, ...AFTER])
    await takeBack('PC', 'JG', [MON]); assert.equal((await daysOff('JG', 'vacation')).length, 4, 'PC can take it again: PD never put it back')
  })
  test('putting back is refused once they are on call then, asked for something else, or the day passed; and never your own', async () => {
    await vacation(MON, FRI); await takeBack('PC', 'JG', WEEK); await confirmDays({ [MON]: 'JG' }); await request('JG', 'no_call', TUE)
    await refused(putBack('PC', 'JG', [MON, WED]), /JG is on call Mon Apr 12 now\. That call has to go to someone else/)
    await refused(putBack('PC', 'JG', [TUE]), /JG has another request that includes Tue Apr 13/); await refused(putBack('JG', 'JG', [WED]), /Only a scheduler/)
    await refused(putBack('PC', 'JG', ['2027-04-20']), /Tue Apr 20 wasn't taken back/)
    await itIs(THU); await refused(putBack('PC', 'JG', [WED]), /Wed Apr 14 already passed/); await putBack('PC', 'JG', [THU])
    await vacation('2027-05-04', '2027-05-04', 'MW'); await takeBack('PC', 'MW', ['2027-05-04']); await refused(putBack('MW', 'MW', ['2027-05-04']), /can't put back your own/)
  })
  test('asking for the day again replaces the taken-back one, whatever comes of it', async () => {
    await vacation(WED, WED); await takeBack('PC', 'JG', [WED]); const again = await request('JG', 'vacation', WED)
    await db.query("update requests set created_at = created_at + interval '1 minute' where id = $1", [again]) // one transaction, so one time
    await deny('PC', again); await refused(putBack('PC', 'JG', [WED]), /changed since/)
  })
  test('call they have in a weekend next to a day put back stays theirs', async () => {
    await vacation(MON, FRI); await takeBack('PC', 'JG', [FRI]); await confirmDays({ [AFTER[0]]: 'JG' })
    assert.deepEqual((await putBack('PC', 'JG', [FRI])).blocks, [AFTER[1]]); assert.equal(await onCall(AFTER[0]), 'JG')
  })
  test('the emails: one to the person and one to whoever approved it, with the note and the weekends', async () => {
    await vacation(MON, FRI, 'JG', 'PC'); const one = await mail(() => takeBack('PD', 'JG', [FRI], 'Call me?'))
    assert.deepEqual(one.result.emailed, ['JG', 'PC']); assert.deepEqual(one.mail.map((m) => m.to), ['jg@test', 'pc@test'])
    assert.equal(one.mail[0].subject, 'Call schedule: PD took back days from your vacation')
    assert.equal(one.mail[0].text, 'PD took back this day of your approved vacation: Fri Apr 16. The rest of your vacation stays as it is. You can also be put on call again Sat Apr 17 – Sun Apr 18, which the vacation was blocking.\n\nPD\'s note: "Call me?"')
    assert.equal(one.mail[1].text, 'PD took back this day of JG\'s vacation, which you approved: Fri Apr 16.\n\nPD\'s note: "Call me?"')
    assert.equal((await mail(() => takeBack('PD', 'JG', [WED]))).mail[0].text, 'PD took back this day of your approved vacation: Wed Apr 14. The rest of your vacation stays as it is.')
    assert.match((await mail(() => takeBack('PC', 'JG', [MON, TUE, THU]))).mail[0].text, /these days of your approved vacation: Mon Apr 12 – Tue Apr 13, Thu Apr 15\. That was all of it\. You can also/)
  })
  test('PD is told what they can do about it, and hears when nobody else would; putting back tells the person and who took it', async () => {
    await vacation(MON, FRI, 'JG', 'PD'); const taken = await mail(() => takeBack('PC', 'JG', [WED])); assert.deepEqual(taken.mail.map((m) => m.to), ['jg@test', 'pd@test'])
    assert.equal(taken.mail[1].text, "PC took back this day of JG's vacation, which you approved: Wed Apr 14. You can put it back on the calendar. After that, only you can take it again.")
    const back = await mail(() => putBack('PD', 'JG', [WED])); assert.deepEqual(back.result.emailed, ['JG', 'PC'])
    assert.equal(back.mail[0].text, "PD put back this day of your vacation: Wed Apr 14. You're off then again.")
    assert.equal(back.mail[1].text, "PD put back this day of JG's vacation, which you had taken back: Wed Apr 14. The chair's decision is final, so only the chair can take it again.")
    await takeBack('PC', 'JG', [FRI]); const own = await mail(() => putBack('PC', 'JG', [FRI])); assert.deepEqual(own.mail.map((m) => m.to), ['jg@test'], 'not about your own action')
    assert.equal(own.mail[0].text, "PC put back this day of your vacation: Fri Apr 16. You're off then again. You're also off call again Sat Apr 17 – Sun Apr 18.")
  })
  test('a vacation asked for in two parts is one step and one email to the person; each approver hears about their own days', async () => {
    await vacation(MON, TUE, 'JG', 'PC'); await vacation(WED, FRI, 'JG', 'MW'); const { result, mail: got } = await mail(() => takeBack('PD', 'JG', [TUE, WED]))
    assert.deepEqual(result.emailed, ['JG', 'MW', 'PC']); assert.match(got[0].text, /these days of your approved vacation: Tue Apr 13 – Wed Apr 14\. The rest/)
    assert.match(got[1].text, /which you approved: Wed Apr 14\./); assert.match(got[2].text, /which you approved: Tue Apr 13\./)
    const whole = await mail(() => takeBack('PD', 'JG', [MON])); assert.match(whole.mail[0].text, /The rest of your vacation stays/, 'the second part is still there')
  })
  test('someone who switched those emails off gets none, and it still goes through', async () => {
    await vacation(MON, FRI, 'JG', 'MW'); await as('JG', 'update_my_notifications', { p_notify: { decisions: false } })
    const { result, mail: got } = await mail(() => takeBack('PC', 'JG', [WED])); assert.deepEqual(result.emailed, ['MW']); assert.deepEqual(got.map((m) => m.to), ['mw@test'])
  })
  test('it is logged: who, when, and what the request was before', async () => {
    await vacation(MON, FRI, 'JG', 'MW'); await takeBack('PC', 'JG', WEEK)
    const [log] = await rows("select old_row->>'status' as was, new_row->>'status' as is, actor from audit_log where table_name = 'requests' and new_row->>'status' = 'taken_back'")
    assert.deepEqual(log, { was: 'approved', is: 'taken_back', actor: user.PC })
  })
  test('a month can be saved with them on it once the day is taken back', async () => {
    await vacation(WED, WED); await refused(saveMonth('PC', '2027-04', { [WED]: 'JG' }), /JG/); await takeBack('PC', 'JG', [WED])
    await saveMonth('PC', '2027-04', { [WED]: 'JG' }); assert.equal(await onCall(WED), 'JG')
  })
})

describe('Vacation next to call, and giving days back (#40)', () => {
  const vacation = async (a, b, who = 'JG') => { const id = await request(who, 'vacation', a, b); await approve('PD', id); return id }
  const state = async (id) => (await rows('select status::text, days::text[] as days from requests where id = $1', [id]))[0]
  const WEEK = ['2027-04-12', '2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16']

  test('call in the weekend next to it: asked for and approved with a note, the call stays, and the rest of the weekend is blocked', async () => {
    await confirmDays({ '2027-04-17': 'JG' }); const id = await request('JG', 'vacation', '2027-04-12', '2027-04-16')
    assert.deepEqual(await notes(id, 'PD'), [
      { rule: 'Vacation blackout', level: 'note', note: 'JG is on call Sat Apr 17, next to this vacation, and keeps that call' },
      { rule: 'Vacation blackout', level: 'info', note: 'Also keeps JG off call Fri Apr 9 – Sun Apr 11, Sun Apr 18, next to a Monday or Friday off' }])
    await approve('PD', id); assert.equal(await onCall('2027-04-17'), 'JG')
    assert.deepEqual(await daysOff('JG', 'blackout'), ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-18'])
    await swap('JG', 'SC', ['2027-04-17']); assert.ok((await daysOff('JG', 'blackout')).includes('2027-04-17'), 'blocked once swapped away')
  })
  test('the day after a call is already off: nothing to ask for on its own, but the whole week can be', async () => {
    await confirmDays({ '2027-04-16': 'JG', '2027-04-17': 'JG', '2027-04-18': 'JG' })
    await refused(request('JG', 'vacation', '2027-04-19'), /on call Sun Apr 18, so you're post-call and already off Mon Apr 19\. There's nothing to ask for/)
    await vacation('2027-04-19', '2027-04-23')
    assert.equal((await daysOff('JG', 'vacation')).length, 5); assert.deepEqual(await daysOff('JG', 'blackout'), ['2027-04-24', '2027-04-25'])
  })
  test('an approved call: withdraw it and ask for the vacation, two requests; the vacation waits until the call is released', async () => {
    const call = await request('JG', 'call', '2027-04-14'); await approve('PC', call)
    await refused(request('JG', 'vacation', '2027-04-14'), /already have a request that includes Wed Apr 14/)
    await withdraw('JG', call); const id = await request('JG', 'vacation', '2027-04-14')
    assert.deepEqual(await notes(id, 'PD'), [{ rule: 'Release the call first', level: 'block', note: 'JG asked to withdraw the call on Wed Apr 14. Release that call first, then this can be approved' }])
    await refused(approve('PD', id), /Release that call first/); assert.equal(await onCall('2027-04-14'), 'JG')
    await approve('PC', call); await approve('PD', id)
    assert.equal(await onCall('2027-04-14'), null); assert.deepEqual(await daysOff('JG', 'vacation'), ['2027-04-14'])
  })
  test("if the call is kept, the vacation can't be approved, only denied", async () => {
    const call = await request('JG', 'call', '2027-04-14'); await approve('PC', call); await withdraw('JG', call); const id = await request('JG', 'vacation', '2027-04-12', '2027-04-16')
    await deny('PC', call); await refused(approve('PD', id), /another request that includes Wed Apr 14; JG is on call Wed Apr 14/); assert.equal(await deny('PD', id), 'denied')
  })
  test("a day already on the finished schedule isn't released, so it still has to be swapped", async () => {
    const call = await request('JG', 'call', '2027-04-23'); await approve('PC', call); await confirmDays({ '2027-04-19': 'JG' }); await withdraw('JG', call)
    await refused(request('JG', 'vacation', '2027-04-19'), /You're on call Mon Apr 19\. Swap that call/)
    await request('JG', 'vacation', '2027-04-23')
  })
  test('one day given back is a request of its own: the rest stays, and each is decided separately', async () => {
    const id = await vacation('2027-04-12', '2027-04-16')
    const tue = await giveBack('JG', id, '2027-04-13'); const thu = await giveBack('JG', id, '2027-04-15')
    assert.notEqual(tue, thu); assert.deepEqual([await state(id), await state(tue), await state(thu)], [
      { status: 'approved', days: ['2027-04-12', '2027-04-14', '2027-04-16'] }, { status: 'withdrawal_pending', days: ['2027-04-13'] }, { status: 'withdrawal_pending', days: ['2027-04-15'] }])
    assert.deepEqual(await daysOff('JG', 'vacation'), WEEK, 'still off until it is released')
    await approve('PC', tue); await deny('MW', thu)
    assert.deepEqual(await daysOff('JG', 'vacation'), WEEK.filter((d) => d !== '2027-04-13')); assert.equal((await state(thu)).status, 'approved')
    assert.deepEqual(await daysOff('JG', 'blackout'), ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-17', '2027-04-18'])
    await request('JG', 'call', '2027-04-13') // the day is free again
    const mon = await giveBack('JG', id, '2027-04-12'); await approve('PC', mon); assert.deepEqual(await daysOff('JG', 'blackout'), ['2027-04-17', '2027-04-18'])
  })
  test('only the day given back holds up a month', async () => {
    const id = await vacation('2027-04-28', '2027-05-05'); await giveBack('JG', id, '2027-05-05')
    await saveMonth('PC', '2027-04'); await refused(saveMonth('PC', '2027-05'), /JG: withdraw vacation Wed May 5$/m)
  })
  test("only your own approved days, still to come, and nobody decides their own", async () => {
    const id = await request('JG', 'vacation', '2027-04-12', '2027-04-16'); await refused(giveBack('JG', id, '2027-04-13'), /isn't part of an approved vacation/)
    await approve('PD', id); await refused(giveBack('SC', id, '2027-04-13'), /not found/); await refused(giveBack('JG', id, '2027-04-20'), /isn't part of an approved vacation/)
    await itIs('2027-04-14'); await refused(giveBack('JG', id, '2027-04-13'), /Tue Apr 13 has passed, so it can't be given back/)
    const pc = await vacation('2027-04-20', '2027-04-21', 'PC'); await refused(approve('PC', await giveBack('PC', pc, '2027-04-20')), /can't decide/)
  })
  test('the emails name just the day, and the weekend it opens', async () => {
    const id = await vacation('2027-04-12', '2027-04-16'); const before = (await sent()).length
    const mon = await giveBack('JG', id, '2027-04-12'); const mail = (await sent()).slice(before)
    assert.deepEqual(mail.map((m) => m.to).sort(), ['mw@test', 'pc@test', 'pd@test']); assert.equal(mail[0].subject, 'Call schedule: JG asks to give back vacation, Mon Apr 12')
    assert.match(mail[0].text, /give back these vacation days: Mon Apr 12\. That also opens Fri Apr 9 – Sun Apr 11, which the vacation blocks now\./)
    await approve('PC', mon); assert.match((await sent()).at(-1).text, /PC released your vacation request for Mon Apr 12, as you asked/)
  })
  test('a denied vacation approved after all takes only the days not already off, so each day has one request', async () => {
    const id = await request('JG', 'vacation', '2027-04-12', '2027-04-16'); await deny('PC', id); await vacation('2027-04-12', '2027-04-13')
    await overrule('PD', id, 'approved'); assert.deepEqual((await state(id)).days, ['2027-04-14', '2027-04-15', '2027-04-16']); assert.deepEqual(await daysOff('JG', 'vacation'), WEEK)
  })
  const pickDays = (who, days, type = 'vacation') => as(who, 'submit_request', { p_type: type, p_days: days })
  test('a list of days, each clicked once: any order, gaps allowed, one request, and only the days not already asked for', async () => {
    const id = await pickDays('JG', ['2027-04-16', '2027-04-12', '2027-04-13', '2027-04-12']); assert.deepEqual((await state(id)).days, ['2027-04-12', '2027-04-13', '2027-04-16'])
    await approve('PD', id); assert.deepEqual(await daysOff('JG', 'vacation'), ['2027-04-12', '2027-04-13', '2027-04-16']); assert.deepEqual(await daysOff('JG', 'blackout'), ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-17', '2027-04-18'])
    await request('JG', 'call', '2027-04-14') // the day skipped is still open
    assert.deepEqual((await state(await pickDays('JG', ['2027-04-15', '2027-04-16']))).days, ['2027-04-15'])
    await refused(pickDays('JG', ['2027-04-12', '2027-04-16']), /already have a vacation request/)
  })
  test('a list of days follows the same rules: some day, only for vacation, none passed, no call on them', async () => {
    await refused(pickDays('JG', []), /Choose a day/); await refused(as('JG', 'submit_request', { p_type: 'vacation' }), /Choose a day/)
    await refused(pickDays('JG', ['2027-04-20'], 'call'), /one day or one weekend at a time/)
    await confirmDays({ '2027-04-20': 'JG' }); await refused(pickDays('JG', ['2027-04-19', '2027-04-20']), /You're on call Tue Apr 20/)
    await itIs('2027-04-14'); await refused(pickDays('JG', ['2027-04-13', '2027-04-22']), /Tue Apr 13 already passed/)
  })
  test('adding days to a vacation under way sends only the new ones', async () => {
    await vacation('2027-04-12', '2027-04-14'); await itIs('2027-04-14')
    assert.deepEqual(await covers(await request('JG', 'vacation', '2027-04-12', '2027-04-16')), ['2027-04-15', '2027-04-16'])
  })
})

describe("What's past is past (#41)", () => {
  test("a swap can't include a day that has passed, on either side, whether offered or confirmed", async () => {
    await confirmDays({ '2027-05-04': 'JG', '2027-05-05': 'SC', '2027-05-11': 'JG' })
    await itIs('2027-05-10')
    await refused(offer('JG', 'SC', ['2027-05-04']), /Tue May 4 already passed, so it can't be swapped/)
    await refused(offer('JG', 'SC', ['2027-05-11'], ['2027-05-05']), /Wed May 5 already passed/)
    const id = await offer('JG', 'SC', ['2027-05-11'])
    await itIs('2027-05-12'); await refused(confirm('SC', id), /Tue May 11 already passed, so this swap can't go through/)
    assert.equal(await as('SC', 'respond_swap', { p_id: id, p_accept: false }), 'declined')
  })
  test("a request can't include a day that has passed, and one still waiting when its days pass can only be denied", async () => {
    await itIs('2027-04-01')
    const [call, vac] = [await request('JG', 'call', '2027-05-04'), await request('TC', 'vacation', '2027-05-03', '2027-05-07')]
    await itIs('2027-05-10')
    await refused(request('SC', 'vacation', '2027-05-05'), /Wed May 5 already passed/)
    await refused(request('SC', 'vacation', '2027-05-07', '2027-05-14'), /Fri May 7 – Sun May 9 already passed/)
    await refused(approve('PC', call), /Tue May 4 already passed/); await refused(approve('PD', vac), /Mon May 3 – Fri May 7 already passed/)
    assert.deepEqual(await notes(vac, 'PD'), [{ rule: 'Days that have passed', level: 'block', note: 'Mon May 3 – Fri May 7 already passed' }])
    await deny('PC', call); await deny('PD', vac)
  })
  test('saving a month can fill an empty past day, or confirm who is on it, but not switch it to someone else', async () => {
    await confirmDays({ '2027-05-04': 'SC' }); await itIs('2027-06-01')
    await saveMonth('PC', '2027-05', { '2027-05-05': 'JG' })
    assert.deepEqual([await onCall('2027-05-05'), (await rows("select source from assignments where day = '2027-05-24'"))[0].source], ['JG', 'confirmed'])
    await refused(saveMonth('MW', '2027-05', { '2027-05-04': 'PD', '2027-05-28': 'JG' }),
      /Nothing was saved\. May 2027 isn't ready yet\.\nThese days have passed:\n• Tue May 4: SC is on it, so it can't be switched to PD\n• Fri May 28: TC is on it, so it can't be switched to JG/)
    await saveMonth('PC', '2027-06', { '2027-06-01': 'SC' }); await saveMonth('PC', '2027-06', { '2027-06-01': 'JG' }) // today can still change
  })
  test("a past day can't change even by writing to the table directly as an admin; the SQL editor fix still works", async () => {
    await approve('PD', await request('TC', 'vacation', '2027-05-03', '2027-05-07'))
    await confirmDays({ '2027-05-04': 'SC' }); await itIs('2027-05-10')
    await db.exec('savepoint direct')
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user.MW]); await db.exec('set local role authenticated')
    await refused(db.query("update assignments set person_id = $1 where day = '2027-05-04'", [person.TC]), /Tue May 4 has passed, so it can't be changed/)
    await db.exec('rollback to savepoint direct')
    await refused(db.query("delete from unavailable_days where day = '2027-05-03'"), /Mon May 3 has passed/)
    await db.exec('rollback to savepoint direct')
    await db.exec("set local call_schedule.change_past = 'on'")
    await db.query("update assignments set person_id = $1 where day = '2027-05-04'", [person.JG]); assert.equal(await onCall('2027-05-04'), 'JG')
    await db.exec('rollback to savepoint direct')
  })
})

describe('Notes for the scheduler (#48)', () => {
  test('a request that breaks nothing fits the rules', async () => {
    assert.deepEqual(await notes(await request('JG', 'call', '2027-04-20')), [])
    assert.deepEqual(await notes(await request('JG', 'vacation', '2027-05-04', '2027-05-05'), 'PD'), [])
  })
  test('One person per day: a day someone else has blocks approval, and says who', async () => {
    const id = await request('JG', 'call', '2027-04-20'); await give({ '2027-04-20': 'SC' })
    assert.deepEqual(await notes(id), [{ rule: 'One person per day', level: 'block', note: 'Tue Apr 20 is already held by SC' }])
    await refused(approve('PC', id), /Tue Apr 20 is already held by SC/)
  })
  test('Weekend package: a Monday before that someone else keeps', async () => {
    const id = await request('JG', 'call', '2027-04-23'); await give({ '2027-04-19': 'SC' })
    assert.deepEqual(await notes(id), [{ rule: 'Weekend package', level: 'note', note: 'SC already has Mon Apr 19 and keeps it; approving gives JG the other days' }])
  })
  test('Others asked too, and whoever is approved first has the day', async () => {
    const [jg, sc] = [await request('JG', 'call', '2027-04-20'), await request('SC', 'call', '2027-04-20')]
    assert.deepEqual(await notes(jg), [{ rule: 'Others asked too', level: 'note', note: 'SC also asked for Tue Apr 20' }])
    await approve('PC', jg); assert.deepEqual((await notes(sc)).map((n) => n.rule), ['One person per day'])
  })
  test('Day off: a weekend blocked by vacation is a note, and approving takes only those days off', async () => {
    await approve('PD', await request('JG', 'vacation', '2027-11-08', '2027-11-12')) // Veterans Day week
    const id = await request('JG', 'call', '2027-11-05')
    assert.deepEqual(await notes(id), [{ rule: 'Day off', level: 'note', note: "JG is off for the weekend around a vacation Fri Nov 5 – Sun Nov 7. Approving puts JG on call then, and only those days come off JG's time off" }])
    await approve('PC', id); assert.equal(await onCall('2027-11-06'), 'JG')
    assert.deepEqual(await daysOff('JG', 'blackout'), ['2027-11-13', '2027-11-14'])
  })
  test('Swap first, then ask: still blocks, and says which call', async () => {
    await confirmDays({ '2027-04-14': 'SC' }); const id = await request('JG', 'vacation', '2027-04-12', '2027-04-16')
    await swap('SC', 'JG', ['2027-04-14'])
    assert.deepEqual((await notes(id, 'PD')).filter((n) => n.level === 'block'), [{ rule: 'Swap first, then ask', level: 'block', note: 'JG is on call Wed Apr 14. They have to swap that call with someone before this can be approved' }])
  })
  test('Vacation blackout: says which weekends it would newly block', async () => {
    assert.deepEqual(await notes(await request('JG', 'vacation', '2027-04-12', '2027-04-16'), 'PD'),
      [{ rule: 'Vacation blackout', level: 'info', note: 'Also keeps JG off call Fri Apr 9 – Sun Apr 11, Sat Apr 17 – Sun Apr 18, next to a Monday or Friday off' }])
    await approve('PD', await request('SC', 'vacation', '2027-04-12', '2027-04-14'))
    assert.deepEqual(await notes(await request('SC', 'vacation', '2027-04-15', '2027-04-16'), 'PD'),
      [{ rule: 'Vacation blackout', level: 'info', note: 'Also keeps SC off call Sat Apr 17 – Sun Apr 18, next to a Monday or Friday off' }])
  })
  test('One request per day: a denied request asked for again can only be approved after the new one is gone', async () => {
    const id = await request('JG', 'call', '2027-04-20'); await deny('PC', id); const again = await request('JG', 'no_call', '2027-04-20')
    assert.deepEqual(await notes(id, 'PD'), [{ rule: 'One request per day', level: 'block', note: 'JG has another request that includes Tue Apr 20' }])
    await withdraw('JG', again); assert.deepEqual(await notes(id, 'PD'), [])
  })
  test('one kind of request per person per day, whichever came first; a vacation can still be extended', async () => {
    await request('JG', 'call', '2027-04-14')
    await refused(request('JG', 'vacation', '2027-04-12', '2027-04-16'), /You already have a request that includes Wed Apr 14/)
    await request('SC', 'vacation', '2027-04-12', '2027-04-16')
    for (const type of ['call', 'no_call']) await refused(request('SC', type, '2027-04-14'), /You already have a request that includes Wed Apr 14/)
    await refused(request('SC', 'vacation', '2027-04-13', '2027-04-14'), /already have a vacation request for these days/)
    await request('SC', 'vacation', '2027-04-12', '2027-04-19')
  })
  test('a day swapped away no longer counts, so swap first, then ask works', async () => {
    const id = await request('JG', 'call', '2027-04-14'); await approve('PC', id); await swap('JG', 'SC', ['2027-04-14'])
    await itIs('2027-04-01'); assert.equal(await approve('PD', await request('JG', 'vacation', '2027-04-12', '2027-04-16')), 'approved')
  })
  test('the notes are the same for the approval card and for approving: a block is refused with its own words', async () => {
    const id = await request('JG', 'call', '2027-04-23'); await give({ '2027-04-24': 'SC', '2027-04-19': 'TC' })
    const blocks = (await notes(id)).filter((n) => n.level === 'block').map((n) => n.note)
    await refused(approve('PC', id), new RegExp(`^${blocks.join('; ')}\\.$`))
  })
})

describe('Counts', () => {
  test('start from the holiday sign-up sheet, with the Monday before each Monday holiday: 46 days (#45)', async () => {
    assert.deepEqual(await counts('SC'), { weekdays: 4, weekends: 2, holidays: 3, total: 13 })
    const totals = Object.fromEntries(await Promise.all(['JG', 'MW', 'PC', 'PD', 'SC', 'TC'].map(async (p) => [p, (await counts(p)).total])))
    assert.deepEqual(totals, { JG: 4, MW: 6, PC: 0, PD: 11, SC: 13, TC: 12 })
    assert.deepEqual(await Promise.all(['2027-01-11', '2027-02-08', '2027-05-24', '2027-06-28', '2027-08-30', '2027-10-04'].map(onCall)), ['SC', 'SC', 'TC', 'MW', 'TC', 'PD'])
    assert.deepEqual(await counts('PC'), { weekdays: 0, weekends: 0, holidays: 0, total: 0 })
  })
  test('a split weekend is shared by days worked: 0.67 and 0.33', async () => {
    await swap('MW', 'PC', ['2027-07-03'])
    assert.deepEqual([(await counts('MW')).weekends, (await counts('PC')).weekends], [0.67, 0.33])
  })
  test('covering just the Monday holiday earns a holiday and no weekend', async () => {
    await swap('MW', 'PC', ['2027-07-05']); assert.deepEqual(await counts('PC'), { weekdays: 0, weekends: 0, holidays: 1, total: 1 })
  })
  test('a Friday holiday earns a holiday and its share of the weekend', async () => {
    await swap('PD', 'PC', ['2027-06-18']); assert.deepEqual(await counts('PC'), { weekdays: 0, weekends: 0.33, holidays: 1, total: 1 })
  })
  test("Fri Dec 31, 2027 is a call day but not a weekend, and 2026 days don't count", async () => {
    await confirmDays({ '2027-12-31': 'PC', '2026-12-30': 'PC' }); assert.deepEqual(await counts('PC'), { weekdays: 0, weekends: 0, holidays: 1, total: 1 })
  })
  test('the app and the database agree on what every day of 2027 counts for, and the January days built with December (#70)', async () => {
    const holidays = Object.fromEntries((await rows('select observed_date::text as d, rule::text from holidays')).map((h) => [h.d, h]))
    await db.query("insert into assignments (day, person_id, source) select g::date, $1, 'confirmed' from generate_series('2027-01-01'::date, '2028-01-06', interval '1 day') g on conflict (day) do nothing", [person.TC])
    const credits = await rows("select day::text, is_weekday, weekend_credit::float as weekend, is_holiday from day_credits where day between '2027-01-01' and '2028-01-06' order by day")
    assert.equal(credits.length, 371)
    for (const { day, is_weekday, weekend, is_holiday } of credits) {
      const inApp = dayCredit(day, holidays)
      assert.ok(Math.abs(inApp.weekend_blocks - weekend) < 1e-9, `${day}: weekend ${inApp.weekend_blocks} in the app, ${weekend} in the database`)
      assert.deepEqual({ ...inApp, weekend_blocks: 0 }, { weekdays: Number(is_weekday), weekend_blocks: 0, holidays: Number(is_holiday), total: 1 }, day)
    }
  })
  test("a full month matches a tally made here, separately from the database", async () => {
    const order = ['JG', 'MW', 'PC', 'PD', 'SC', 'TC']
    const before = {}
    for (const who of order) before[who] = await counts(who)
    const tally = Object.fromEntries(order.map((who) => [who, { weekdays: 0, weekendDays: 0, total: 0 }]))
    const march = {}
    for (let d = 1; d <= 31; d++) {
      const date = new Date(Date.UTC(2027, 2, d))
      const isWeekday = date.getUTCDay() >= 1 && date.getUTCDay() <= 4 // Mon–Thu
      const who = isWeekday ? order[(d * 5) % 6] : order[Math.floor((d + 2) / 7) % 6] // one person per Fri–Sun
      march[date.toISOString().slice(0, 10)] = who
      tally[who].total++
      tally[who][isWeekday ? 'weekdays' : 'weekendDays']++
    }
    await confirmDays(march)
    for (const who of order) {
      const t = tally[who]
      assert.deepEqual(await counts(who), {
        weekdays: before[who].weekdays + t.weekdays,
        weekends: +(before[who].weekends + t.weekendDays / 3).toFixed(2),
        holidays: before[who].holidays, // March 2027 has none
        total: before[who].total + t.total,
      }, who)
    }
  })
})

// The confirmed 2026 totals (Nov 28, 2026), typed in from Matt's table and not worked out from the days:
// Sun, Mon, Tue, Wed, Thu, Fri, Sat, total, weekends, then holidays.
const FINAL_2026 = {
  JG: [7, 6, 8, 11, 10, 7, 7, 56, 7, 0],
  MW: [7, 9, 8, 10, 8, 7, 7, 56, 7, 2],
  PC: [9, 7, 2, 12, 10, 9, 9, 58, 9, 0],
  PD: [9, 9, 14, 6, 7, 9, 9, 63, 9, 3],
  SC: [9, 9, 17, 9, 7, 9, 9, 69, 9, 3],
  TC: [11, 12, 3, 4, 11, 11, 11, 63, 11, 3],
}
describe('The 2026 schedule (#66)', () => {
  const totals = async (year, scope) => Object.fromEntries((await rows('select initials, sun, mon, tue, wed, thu, fri, sat, total, weekend_blocks, holidays from counts where year = $1 and scope = $2 order by initials', [year, scope]))
    .map(({ initials, ...n }) => [initials, Object.values(n).map(Number)]))

  test('every day of 2026 has someone, and the counts match the confirmed totals', async () => {
    assert.equal((await rows("select 1 from generate_series('2026-01-01'::date, '2026-12-31', interval '1 day') g join assignments a on a.day = g::date and a.source = 'confirmed'")).length, 365)
    assert.deepEqual(await totals(2026, 'actual'), FINAL_2026); assert.deepEqual(await totals(2026, 'anticipated'), FINAL_2026)
  })
  test('one person has each weekend, with its Monday holiday or Thanksgiving', async () => {
    const split = await rows("select block_friday(day) as friday from assignments where day < '2027-01-01' and block_friday(day) is not null group by 1 having count(distinct person_id) > 1")
    assert.deepEqual(split, [])
    assert.deepEqual(await Promise.all(['2026-01-01', '2026-01-19', '2026-05-25', '2026-07-03', '2026-11-11', '2026-11-26', '2026-12-13', '2026-12-25', '2026-12-31'].map(onCall)), ['PD', 'SC', 'PD', 'TC', 'SC', 'MW', 'PC', 'PD', 'PD'])
  })
  test('2026 adds nothing to 2027', async () => {
    const before = await totals(2027, 'anticipated')
    await db.exec("set local call_schedule.change_past = 'on'; delete from assignments where day < '2027-01-01'")
    assert.deepEqual(await totals(2027, 'anticipated'), before)
  })
  test('2026 months have no days to build, and once it is 2027 nothing in 2026 can change', async () => {
    const data = { holidays: {}, settings: { 2027: {} } }
    for (const ym of ['2026-01', '2026-06', '2026-12']) {
      assert.deepEqual((await rows('select month_days($1) as d', [`${ym}-01`]))[0].d, []); assert.deepEqual(monthDays(ym, data), [])
    }
    await itIs('2027-01-01')
    await refused(offer('MW', 'TC', ['2026-12-29']), /passed/)
    await refused(request('SC', 'vacation', '2026-12-30'), /passed/)
    await db.exec('savepoint past')
    await refused(db.query("update assignments set person_id = $1 where day = '2026-12-31'", [person.TC]), /has passed, so it can't be changed/)
    await db.exec('rollback to savepoint past')
  })
})

describe('Building a month on the calendar (#32)', () => {
  const days = async (month) => (await rows('select array(select unnest(month_days($1))::text) as d', [`${month}-01`]))[0].d
  const draftOf = async (who, month) => (await rows("select days from month_drafts where person_id = $1 and month = $2", [person[who], `${month}-01`]))[0]?.days ?? null

  test("a month is built with its Fridays' packages: February is Feb 1–28 and Thu Mar 4, without Thu Feb 4", async () => {
    const feb = await days('2027-02')
    assert.equal(feb.length, 28); assert.ok(!feb.includes('2027-02-04')); assert.equal(feb.at(-1), '2027-03-04')
    assert.ok((await days('2027-04')).includes('2027-03-29')) // the Monday before the Apr 2 weekend
    assert.ok(!(await days('2027-03')).includes('2027-03-29'))
    assert.equal((await days('2027-01'))[0], '2027-01-01') // Mon Dec 28, 2026 isn't on this schedule
    assert.deepEqual((await days('2027-12')).slice(-3), ['2028-01-01', '2028-01-02', '2028-01-06']) // the Dec 31 weekend
    assert.ok((await days('2027-11')).includes('2027-11-11')) // Veterans Day goes with no weekend
  })
  test('the calendar works out packages and months exactly as the database does, every day of 2027', async () => {
    const holidays = Object.fromEntries((await rows('select observed_date::text as d, rule::text from holidays')).map((h) => [h.d, h]))
    const data = { holidays, settings: { 2027: {} } }
    const db27 = await rows("select x::text as day, array(select unnest(package_days(x, 'call'))::text) as call, array(select unnest(package_days(x, 'no_call'))::text) as no_call, to_char(schedule_month(x), 'YYYY-MM') as month from generate_series('2027-01-01'::date, '2027-12-31', '1 day') g, cast(g as date) x")
    for (const r of db27) {
      assert.deepEqual(packageDays(r.day, holidays), r.call, `call ${r.day}`)
      assert.deepEqual(packageDays(r.day, holidays, 'no_call'), r.no_call, `no call ${r.day}`)
      assert.equal(scheduleMonth(r.day, holidays), r.month, r.day)
    }
    for (let m = 1; m <= 12; m++) {
      const ym = `2027-${String(m).padStart(2, '0')}`
      assert.deepEqual(monthDays(ym, data), await days(ym), ym)
    }
  })
  test('the requests the app says to decide first are exactly the ones the database stops for, whoever asked first on top (#72)', async () => {
    const ask = async (who, sentAt, type, start, end) => { const id = await request(who, type, start, end); await db.query('update requests set created_at = $2 where id = $1', [id, sentAt]); return id }
    await ask('JG', '2026-12-10T15:00Z', 'vacation', '2027-03-01') // a Monday off blocks Feb 27–28, so it holds up February too
    await ask('TC', '2026-12-10T16:00Z', 'vacation', '2027-03-02') // a Tuesday off doesn't
    await ask('SC', '2026-12-12T15:00Z', 'call', '2027-03-09')
    await ask('PD', '2026-12-11T15:00Z', 'no_call', '2027-03-09') // the same day, sent before SC's
    await ask('MW', '2026-12-13T15:00Z', 'call', '2027-02-26') // crosses into March: Mon Feb 22 to Thu Mar 4
    const out = await ask('JG', '2026-12-09T15:00Z', 'call', '2027-04-20'); await approve('PC', out); await withdraw('JG', out)
    await deny('PC', await ask('TC', '2026-12-09T16:00Z', 'no_call', '2027-02-09')) // decided, so it holds up nothing

    const requests = await rows('select id, person_id, type::text, status::text, days::text[] as days, to_json(created_at) as created_at from requests order by requests.created_at desc') // newest first, as the app loads them
    const initials = Object.fromEntries(Object.entries(person).map(([who, id]) => [id, who]))
    const line = (r) => `• ${initials[r.person_id]}: ${r.status === 'withdrawal_pending' ? 'withdraw ' : ''}${r.type.replace('_', ' ')} ${dayList(r.days)}`
    const app = {}
    for (const m of ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05']) {
      app[m] = waitingOn({ requests }, await days(m)).map(line)
      const message = await saveMonth('PC', m, {}, { fill: false }).then(() => '', (e) => e.message)
      assert.match(message, /still open/); assert.deepEqual([...app[m]].sort(), message.split('\n').filter((l) => l.startsWith('• ')).sort(), m)
    }
    assert.deepEqual(Object.values(app).map((l) => l.length), [0, 2, 4, 1, 0])
    assert.deepEqual(app['2027-03'].slice(-2), ['• PD: no call Tue Mar 9', '• SC: call Tue Mar 9'], 'the same day: whoever asked first')
  })
  test("each person's days in a month, as the app adds them up while building, match the database's credits for the month's days (#74)", async () => {
    const holidays = Object.fromEntries((await rows('select observed_date::text as d, rule::text from holidays')).map((h) => [h.d, h]))
    const assignments = Object.fromEntries((await rows('select day::text, person_id, source from assignments')).map((a) => [a.day, a]))
    const data = { holidays, assignments, settings: { 2027: {} } }
    for (let m = 1; m <= 12; m++) {
      const ym = `2027-${String(m).padStart(2, '0')}`
      const credits = await rows(`select person_id, count(*) filter (where is_weekday)::int as weekdays, sum(weekend_credit)::float as weekend_blocks, count(*) filter (where is_holiday)::int as holidays, count(*)::int as total
        from day_credits where day = any(month_days($1)) group by person_id`, [`${ym}-01`])
      const inApp = monthCounts(data, {}, monthDays(ym, data))
      const round = (c) => ({ ...c, weekend_blocks: Math.round(c.weekend_blocks * 100) / 100 })
      assert.deepEqual(Object.fromEntries(Object.entries(inApp).map(([p, c]) => [p, round(c)])), Object.fromEntries(credits.map(({ person_id, ...c }) => [person_id, round(c)])), ym)
    }
    const jan = monthCounts(data, {}, monthDays('2027-01', data))
    assert.equal(jan[person.SC].total, 6); assert.equal(jan[person.JG].total, 4)
    const moved = monthCounts(data, { '2027-01-07': person.TC }, monthDays('2027-01', data)) // a draft day moves both numbers
    assert.equal(moved[person.JG].total, 3); assert.equal(moved[person.TC].total, 1)
  })
  test('every day has to be filled before the month can be saved, and nothing is saved until then', async () => {
    await refused(saveMonth('PC', '2027-03', { '2027-03-02': 'SC' }, { fill: false }),
      /Nothing was saved\. March 2027 isn't ready yet\.\nThese days are still open: Mon Mar 1, Wed Mar 3, Fri Mar 5 – Sun Mar 28, Tue Mar 30 – Thu Apr 1$/)
    assert.equal(await onCall('2027-03-02'), null)
  })
  test('saving confirms every day of the month, approved ones included, and shows who saved it', async () => {
    const mw = await request('MW', 'call', '2027-03-10'); await approve('PC', mw)
    await db.exec('delete from net.sent') // the request and approval emails (#6)
    const result = await saveMonth('PC', '2027-03')
    assert.equal(result.saved, 30); assert.deepEqual(result.moved, []); assert.deepEqual(result.emailed, []) // without Thu Mar 4 and Mon Mar 29, with Thu Apr 1
    assert.deepEqual(await rows("select count(*)::int as n from assignments where day = any(month_days('2027-03-01')) and source = 'confirmed'"), [{ n: 30 }])
    assert.deepEqual(await rows("select person_id = $1 as mw, request_id = $2 as same from assignments where day = '2027-03-10'", [person.MW, mw]), [{ mw: true, same: true }])
    assert.deepEqual(await rows("select month::text, saved_by = $1 as pc from month_saves", [person.PC]), [{ month: '2027-03-01', pc: true }])
    assert.deepEqual(await sent(), [])
  })
  test('the draft is kept for its owner alone, and goes once the month is saved', async () => {
    await as('PC', 'save_draft', { p_month: '2027-03-01', p_days: { '2027-03-02': person.SC } })
    assert.deepEqual(await draftOf('PC', '2027-03'), { '2027-03-02': person.SC })
    const seenBy = async (who) => { await db.exec('savepoint look'); await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user[who]]); await db.exec('set local role authenticated'); const r = await rows('select count(*)::int as n from month_drafts'); await db.exec('rollback to savepoint look'); return r[0].n }
    assert.deepEqual([await seenBy('PC'), await seenBy('PD'), await seenBy('MW'), await seenBy('JG')], [1, 0, 0, 0])
    await refused(as('PC', 'save_draft', { p_month: '2027-03-01', p_days: { '2027-03-29': person.SC } }), /2027-03-29 isn't part of March 2027/)
    await as('PD', 'save_draft', { p_month: '2027-03-01', p_days: { '2027-03-03': person.TC } })
    await saveMonth('PC', '2027-03', { '2027-03-02': 'SC' })
    assert.deepEqual([await draftOf('PC', '2027-03'), await draftOf('PD', '2027-03')], [null, { '2027-03-03': person.TC }]) // PD's draft stays, for PD to check
    await as('PC', 'save_draft', { p_month: '2027-04-01', p_days: {} }); assert.equal(await draftOf('PC', '2027-04'), null)
  })
  test('an approved call can be given to someone else: the person and whoever approved it are emailed', async () => {
    await db.query("update people set email = 'mw@work.test' where initials = 'MW'")
    const mw = await request('MW', 'call', '2027-03-05'); await approve('PD', mw) // Mon Mar 1, Fri Mar 5 – Sun Mar 7, Thu Mar 11
    await db.exec('delete from net.sent') // the request and approval emails (#6)
    const result = await saveMonth('PC', '2027-03', { '2027-03-11': 'TC' })
    assert.deepEqual(result.moved, [{ day: '2027-03-11', from: 'MW', to: 'TC' }]); assert.deepEqual(result.emailed, ['MW', 'PD'])
    for (const d of ['2027-03-01', '2027-03-05', '2027-03-07']) assert.equal(await onCall(d), 'MW') // the rest of the package stays
    assert.equal(await onCall('2027-03-11'), 'TC')
    const [toMW, toPD] = await sent()
    assert.equal(toMW.to, 'mw@work.test'); assert.match(toMW.text, /PC changed the March 2027 call schedule, and these days are no longer yours:\n\nThu Mar 11 \(now TC\)\n\nThey came from your approved call request\./)
    assert.equal(toPD.to, 'pd@test'); assert.match(toPD.text, /moved days from a call request you approved for MW:\n\nThu Mar 11 \(MW to TC\)/)
    assert.deepEqual(await rows("select old_row->>'person_id' = $1 as from_mw, new_row->>'person_id' = $2 as to_tc from audit_log where table_name = 'assignments' and row_key = '2027-03-11' and action = 'UPDATE' order by id desc limit 1", [person.MW, person.TC]),
      [{ from_mw: true, to_tc: true }], 'the move is in the log')
  })
  test('a holiday sign-up can be given to someone else too; nobody is emailed who switched those emails off', async () => {
    const result = await saveMonth('PC', '2027-02', { '2027-02-12': 'TC' })
    assert.deepEqual(result.emailed, ['SC']); assert.match((await sent())[0].text, /Fri Feb 12 \(now TC\)\n\nThey came from the holiday sign-up\./)
    await as('SC', 'update_my_notifications', { p_notify: { decisions: false } })
    await db.exec('delete from net.sent'); await saveMonth('PC', '2027-02', { '2027-02-13': 'TC' })
    assert.deepEqual(await sent(), [])
  })
  test('nobody is emailed about their own days, and a package click never takes an approved day: only a direct change does', async () => {
    const pc = await request('PC', 'call', '2027-03-10'); await approve('PD', pc)
    const result = await saveMonth('PC', '2027-03', { '2027-03-10': 'JG' })
    assert.deepEqual(result.emailed, ['PD']) // whoever approved it; PC made the change
  })
  test("days from a swap stay with the person who took them, and so do days that have passed", async () => {
    await saveMonth('PC', '2027-03', { '2027-03-02': 'SC' }); await swap('SC', 'JG', ['2027-03-02'])
    await refused(saveMonth('PC', '2027-03', { '2027-03-02': 'TC' }), /These days came from a swap:\n• Tue Mar 2: JG has it from a swap, so it stays with JG/)
    await itIs('2027-03-05'); await refused(saveMonth('PC', '2027-03', { '2027-03-03': 'PD' }), /Wed Mar 3: [A-Z]+ is on it, so it can't be switched to PD/)
  })
  test('a saved month can be built again: days still to come change, and the same checks run', async () => {
    await saveMonth('PC', '2027-03', { '2027-03-16': 'SC' }); await itIs('2027-03-10')
    const result = await saveMonth('MW', '2027-03', { '2027-03-16': 'JG' })
    assert.deepEqual(result.moved, [{ day: '2027-03-16', from: 'SC', to: 'JG' }]); assert.equal(await onCall('2027-03-16'), 'JG')
    assert.match((await sent()).at(-1).text, /MW changed the March 2027 call schedule[\s\S]*Tue Mar 16 \(now JG\)\n\nIf you'd like/)
    assert.equal((await rows("select count(*)::int as n from month_saves where month = '2027-03-01'"))[0].n, 2)
  })
  test("a month can be saved on its deadline day; after that, someone else's day can't be requested (#35)", async () => {
    await itIs('2027-02-15'); await saveMonth('PC', '2027-03', { '2027-03-09': 'TC' })
    await refused(request('JG', 'call', '2027-03-09'), /TC already has Tue Mar 9/)
    await refused(request('TC', 'no_call', '2027-03-09'), /You're on call Tue Mar 9/)
  })
  test("a day that isn't part of the month, or someone who isn't on the schedule, is refused", async () => {
    await refused(saveMonth('PC', '2027-03', { '2027-03-29': 'SC' }), /2027-03-29 isn't part of March 2027/)
    await refused(as('PC', 'save_month', { p_month: '2027-03-01', p_days: { '2027-03-02': '00000000-0000-0000-0000-000000000000' } }), /Nobody has the id/)
  })
})

describe('Post-call: nobody is on call the day after a call (#60, #62)', () => {
  const THU = '2027-04-15', WEEKEND = ['2027-04-16', '2027-04-17', '2027-04-18']
  const each = (days, who) => Object.fromEntries(days.map((d) => [d, who]))
  const save = (days) => saveMonth('PC', '2027-04', days)
  const texts = async (id) => (await notes(id)).filter((n) => n.rule === 'Post-call').map((n) => `${n.level}: ${n.note}`)

  test('which days a call closes: the next day, or its whole block, and nothing inside a block', async () => {
    for (const [day, closed] of Object.entries({
      '2027-04-12': ['2027-04-13'], '2027-04-13': ['2027-04-14'], '2027-04-14': ['2027-04-15'],                    // Mon, Tue, Wed
      '2027-04-15': WEEKEND, '2027-04-16': [], '2027-04-17': [], '2027-04-18': ['2027-04-19'],                     // Thu, Fri, Sat, Sun
      '2027-02-11': ['2027-02-12', '2027-02-13', '2027-02-14', '2027-02-15'], '2027-02-14': [], '2027-02-15': ['2027-02-16'], // Presidents' Day
      '2027-06-17': ['2027-06-18', '2027-06-19', '2027-06-20'], '2027-06-20': ['2027-06-21'],                      // a Friday holiday
      '2027-11-24': ['2027-11-25', '2027-11-26', '2027-11-27', '2027-11-28'], '2027-11-25': [], '2027-11-28': ['2027-11-29'], // Thanksgiving
      '2027-11-10': ['2027-11-11'], '2027-11-11': ['2027-11-12', '2027-11-13', '2027-11-14'],                      // Veterans Day
    })) assert.deepEqual((await rows('select post_call_days($1)::text[] as x', [day]))[0].x, closed, day)
  })
  test('a weekday: refused the day after and the day before, two days apart is fine', async () => {
    await confirmDays({ '2027-04-13': 'JG' })
    await refused(save({ '2027-04-14': 'JG' }), /These people would be on call while they're post-call:\n• JG: on call Tue Apr 13, then Wed Apr 14$/)
    await refused(save({ '2027-04-12': 'JG' }), /• JG: on call Mon Apr 12, then Tue Apr 13$/)
    await refused(save({ '2027-04-20': 'JG', '2027-04-21': 'JG' }), /• JG: on call Tue Apr 20, then Wed Apr 21$/)
    await save({ '2027-04-15': 'JG' }); assert.equal(await onCall('2027-04-15'), 'JG')
  })
  test('the Monday after a weekend is closed, from any part of it that includes the Sunday', async () => {
    await confirmDays(each(WEEKEND, 'JG')); await refused(save({ '2027-04-19': 'JG' }), /• JG: on call Sun Apr 18, then Mon Apr 19$/)
    await confirmDays({ '2027-04-18': 'SC' }); await save({ '2027-04-19': 'JG' }); assert.equal(await onCall('2027-04-19'), 'JG')
  })
  test("a holiday weekend is one block: its Monday is fine, the Tuesday after isn't, and the Thursday before closes all of it", async () => {
    await refused(saveMonth('PC', '2027-02', { '2027-02-16': 'SC' }), /• SC: on call Mon Feb 15, then Tue Feb 16$/) // SC signed up for Presidents' Day
    await refused(saveMonth('PC', '2027-02', { '2027-02-11': 'JG', '2027-02-15': 'JG' }), /• JG: on call Thu Feb 11, then Mon Feb 15$/)
    await saveMonth('PC', '2027-02'); assert.deepEqual([await onCall('2027-02-14'), await onCall('2027-02-15')], ['SC', 'SC'])
  })
  test('a package that already has call next to it: only the days that change are checked, and splitting it still works', async () => {
    await confirmDays({ '2027-04-13': 'JG' }) // so JG can't have Mon Apr 12
    await refused(save({ '2027-04-12': 'JG', ...each(WEEKEND, 'JG') }), /• JG: on call Mon Apr 12, then Tue Apr 13$/)
    await save({ '2027-04-12': 'SC', ...each(WEEKEND, 'JG') }); assert.equal(await onCall('2027-04-17'), 'JG')
  })
  test('Nov 5 and Nov 12, with Veterans Day between: the same person only if someone else has the Monday', async () => {
    const nov5 = each(['2027-11-05', '2027-11-06', '2027-11-07'], 'PD'), nov12 = each(['2027-11-12', '2027-11-13', '2027-11-14', '2027-11-18'], 'PD')
    await refused(saveMonth('PC', '2027-11', { ...nov5, ...nov12, '2027-11-08': 'PD' }), /• PD: on call Sun Nov 7, then Mon Nov 8$/)
    await saveMonth('PC', '2027-11', { ...nov5, ...nov12, '2027-11-08': 'JG' }); assert.equal(await onCall('2027-11-13'), 'PD')
  })
  test('saving a month refuses it for every scheduler, names the Thursday, and saves nothing', async () => {
    for (const who of ['PC', 'PD', 'MW']) {
      await refused(saveMonth(who, '2027-04', { [THU]: 'JG', ...each(WEEKEND, 'JG') }),
        /These people would be on call while they're post-call:\n• JG: on call Thu Apr 15, then Fri Apr 16 – Sun Apr 18$/)
    }
    assert.equal(await onCall(THU), null)
  })
  test('any one day of the Fri–Sun counts, whichever of the two is already on the schedule', async () => {
    await confirmDays({ [THU]: 'JG' })
    for (const d of WEEKEND) await refused(save({ [d]: 'JG' }), /• JG: on call Thu Apr 15, then /)
    await confirmDays({ [THU]: 'SC', '2027-04-18': 'JG' })
    await refused(save({ [THU]: 'JG' }), /• JG: on call Thu Apr 15, then Sun Apr 18$/)
  })
  test('after a Thursday the Monday is free, and so is the weekend before it', async () => {
    await save({ [THU]: 'JG', '2027-04-19': 'JG', ...each(['2027-04-09', '2027-04-10', '2027-04-11'], 'JG'), ...each(WEEKEND, 'SC') })
    assert.equal(await onCall(THU), 'JG')
  })
  test('moving the Thursday moves the block, in the same save or in a swap', async () => {
    await confirmDays({ [THU]: 'JG' })
    await refused(save({ [THU]: 'SC', ...each(WEEKEND, 'SC') }), /• SC: on call Thu Apr 15/)
    await swap('JG', 'SC', [THU])
    await refused(save(each(WEEKEND, 'SC')), /• SC: on call Thu Apr 15/)
    await save(each(WEEKEND, 'JG')); assert.equal(await onCall('2027-04-17'), 'JG')
  })
  test('across months: Thu Mar 4 is built with February and its weekend with March', async () => {
    await confirmDays(each(['2027-03-05', '2027-03-06', '2027-03-07'], 'JG'))
    await refused(saveMonth('PC', '2027-02', { '2027-03-04': 'JG' }), /• JG: on call Thu Mar 4, then Fri Mar 5 – Sun Mar 7$/)
    await saveMonth('PC', '2027-02', { '2027-03-04': 'SC' })
  })
  test('across months: the weekend of Jan 29 is built with January, and Mon Feb 1 with February', async () => {
    await confirmDays(each(['2027-01-29', '2027-01-30', '2027-01-31'], 'JG'))
    await refused(saveMonth('PC', '2027-02', { '2027-02-01': 'JG' }), /• JG: on call Sun Jan 31, then Mon Feb 1$/)
  })
  test('Thanksgiving is one package; the Thursday after it, and Veterans Day, block as usual', async () => {
    const id = await request('JG', 'call', '2027-11-25'); assert.deepEqual(await texts(id), []); await approve('PC', id)
    await refused(saveMonth('PC', '2027-12', { '2027-12-04': 'JG' }), /• JG: on call Thu Dec 2, then Sat Dec 4$/)
    assert.deepEqual(await texts(await request('SC', 'call', '2027-11-13')), ['note: SC is on call Thu Nov 11, so SC is post-call Fri Nov 12 – Sun Nov 14'])
    await refused(saveMonth('PC', '2027-11', { '2027-11-24': 'JG' }), /• JG: on call Wed Nov 24, then Thu Nov 25 – Sun Nov 28$/)
  })
  test('asking for call next to your own call goes in on any day, with a note, and approving it works (#62)', async () => {
    await confirmDays({ '2027-04-13': 'JG', [THU]: 'TC', '2027-04-21': 'SC' })
    const after = await request('JG', 'call', '2027-04-14')
    assert.deepEqual(await texts(after), ['note: JG is on call Tue Apr 13, so JG is post-call Wed Apr 14'])
    assert.match((await sent())[0].text, /JG is on call Tue Apr 13, so JG is post-call Wed Apr 14/, 'the email to the schedulers says so too')
    assert.deepEqual(await texts(await request('SC', 'call', '2027-04-20')), ['note: SC is on call Wed Apr 21, and Tue Apr 20 would make SC post-call then'])
    assert.deepEqual(await texts(await request('TC', 'call', '2027-04-17')), ['note: TC is on call Thu Apr 15, so TC is post-call Fri Apr 16 – Sun Apr 18'], 'after a Thursday on its own too')
    await approve('PC', after); assert.equal(await onCall('2027-04-14'), 'JG')
    await request('JG', 'no_call', '2027-04-16') // no call is always fine
  })
  test("back-to-back call that was asked for and approved doesn't hold up the month", async () => {
    await confirmDays({ '2027-04-13': 'JG' }); await approve('PC', await request('JG', 'call', '2027-04-14'))
    await refused(save({ '2027-04-15': 'JG' }), /• JG: on call Wed Apr 14, then Thu Apr 15$/) // but it isn't a way in for days they didn't ask for
    await save({}); assert.equal(await onCall('2027-04-14'), 'JG')
  })
  test('two weekends in a row can be asked for and approved, waiting or already approved, in either order', async () => {
    const first = await request('JG', 'call', '2027-04-09'); const second = await request('JG', 'call', '2027-04-16')
    assert.deepEqual(await texts(second), [], 'nothing is on the schedule yet')
    await approve('PC', first)
    assert.deepEqual(await texts(second), ['note: JG is on call Sun Apr 11, so JG is post-call Mon Apr 12', 'note: JG is on call Thu Apr 15, so JG is post-call Fri Apr 16 – Sun Apr 18'])
    await approve('PC', second); assert.equal(await onCall('2027-04-17'), 'JG'); assert.equal(await onCall('2027-04-12'), 'JG', 'the Monday between them too')
    const before = await request('JG', 'call', '2027-04-02') // the weekend before two they already have
    assert.deepEqual(await texts(before), ['note: JG is on call Mon Apr 5, and Sun Apr 4 would make JG post-call then', 'note: JG is on call Fri Apr 9 – Sun Apr 11, and Thu Apr 8 would make JG post-call then'])
    await approve('PC', before)
    await save({}); assert.equal(await onCall('2027-04-17'), 'JG', 'and they do not hold up the month')
  })
  test('a clash that comes up while a request waits is a note, and so is approving a denied one after all', async () => {
    const id = await request('JG', 'call', '2027-04-16'); await confirmDays({ [THU]: 'JG' })
    assert.deepEqual(await texts(id), ['note: JG is on call Thu Apr 15, so JG is post-call Fri Apr 16 – Sun Apr 18'])
    await deny('PC', id); assert.equal((await texts(id)).length, 1)
    await overrule('PD', id, 'approved'); assert.equal(await onCall('2027-04-16'), 'JG')
  })
  test('a swap still goes through: the two people decide', async () => {
    await confirmDays({ [THU]: 'JG', '2027-04-18': 'SC' })
    await swap('SC', 'JG', ['2027-04-18']); assert.equal(await onCall('2027-04-18'), 'JG')
    await confirmDays({ '2027-04-20': 'TC', '2027-04-21': 'SC' }); await swap('SC', 'TC', ['2027-04-21']); assert.equal(await onCall('2027-04-21'), 'TC')
  })
  test("the app and the database agree: what every day of 2027 closes, and 200 made-up schedules and changes around plain weeks and each kind of holiday", async () => {
    let seed = 60; const pickOne = (list) => list[Math.floor((seed = (seed * 48271) % 2147483647) / 2147483647 * list.length)]
    const holidays = Object.fromEntries((await rows('select observed_date::text as d, rule from holidays')).map((h) => [h.d, h]))
    const year = await rows("select g::date::text as d, post_call_days(g::date)::text[] as closed from generate_series('2027-01-01'::date, '2027-12-31', interval '1 day') g")
    for (const { d, closed } of year) assert.deepEqual(postCallDays(d, holidays), closed, d)
    let found = 0
    for (const [from, to] of [['2027-06-10', '2027-07-15'], ['2027-11-04', '2027-12-12']]) {
      const days = year.map((x) => x.d).filter((d) => d >= from && d <= to)
      for (let i = 0; i < 100; i++) {
        await db.exec("delete from assignments where day >= '2027-01-01'") // 2026 has passed, so it can't change
        const has = Object.fromEntries(days.map((d) => [d, pickOne(['JG', 'JG', 'SC', null])]).filter(([, w]) => w))
        await confirmDays(has)
        const take = days.filter((d) => has[d] !== 'JG' && pickOne([1, 0, 0, 0])), gone = days.filter((d) => has[d] === 'JG' && pickOne([1, 0, 0]))
        const inApp = postCallAfter({ holidays, assignments: Object.fromEntries(Object.entries(has).map(([d, w]) => [d, { person_id: w }])) }, 'JG', take, gone)
        const inDatabase = await rows('select call::text, days::text[], closed::text[], only_call as "onlyCall" from post_call($1, $2, $3) order by call', [person.JG, take, gone])
        assert.deepEqual(inApp, inDatabase); found += inApp.length
        assert.ok(!inApp.some((c) => ['2027-07-04', '2027-11-25'].includes(c.call)), 'nothing inside a block')
      }
    }
    assert.ok(found > 300, `only ${found} clashes came up`)
  })
})

describe("Someone else's day is a swap, not a request (#35)", () => {
  const ask = (from, to, take, note) => as(from, 'propose_swap', { p_to: person[to], p_give: [], p_take: take, ...(note && { p_note: note }) })
  const mail = async () => rows("select body->>'to' as to, body->>'subject' as subject, body->>'text' as text from net.sent order by id")

  test('a call request naming every day someone else has, whoever has them', async () => {
    await confirmDays({ '2027-04-23': 'SC', '2027-04-24': 'TC', '2027-04-25': 'SC' })
    await refused(request('JG', 'call', '2027-04-24'), /^SC already has Fri Apr 23, Sun Apr 25; TC already has Sat Apr 24\. /)
  })
  test('no call can still be asked for on a day someone else has', async () => {
    await confirmDays({ '2027-04-20': 'SC' })
    await approve('PC', await request('JG', 'no_call', '2027-04-20'))
    assert.equal(await onCall('2027-04-20'), 'SC')
  })
  test("asking for someone's day: nothing changes until they confirm, then it's the asker's, and it's on the swap record", async () => {
    await confirmDays({ '2027-04-20': 'SC' })
    const id = await ask('JG', 'SC', ['2027-04-20'], 'Family visiting the week after')
    assert.equal(await onCall('2027-04-20'), 'SC')
    await confirm('SC', id)
    assert.equal(await onCall('2027-04-20'), 'JG')
    assert.deepEqual(await rows('select status, give_days::text[] as give, take_days::text[] as take from swaps where id = $1', [id]), [{ status: 'confirmed', give: [], take: ['2027-04-20'] }])
  })
  test("the asker can take just one day of someone's package, and the rest stays theirs", async () => {
    const sc = await request('SC', 'call', '2027-04-23'); await approve('PC', sc) // Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29
    await swap2('JG', 'SC', ['2027-04-24'])
    assert.deepEqual(await Promise.all(['2027-04-19', '2027-04-23', '2027-04-24', '2027-04-25', '2027-04-29'].map(onCall)), ['SC', 'SC', 'JG', 'SC', 'SC'])
  })
  test('asking works after the request deadline, up to the day itself', async () => {
    await confirmDays({ '2027-04-20': 'SC' }); await itIs('2027-04-20')
    await refused(request('JG', 'call', '2027-04-20'), /closed on/)
    await swap2('JG', 'SC', ['2027-04-20']); assert.equal(await onCall('2027-04-20'), 'JG')
    await confirmDays({ '2027-04-19': 'SC' }); await itIs('2027-04-21')
    await refused(ask('JG', 'SC', ['2027-04-19']), /Mon Apr 19 already passed, so it can't be swapped/)
  })
  test("you can only ask for days the other person has, and a swap needs at least one day", async () => {
    await confirmDays({ '2027-04-20': 'SC' })
    await refused(ask('JG', 'TC', ['2027-04-20']), /You can only take back days the other person is on call/)
    await refused(ask('JG', 'SC', []), /Pick at least one day/)
  })
  test("the emails say who takes what, either way round", async () => {
    await confirmDays({ '2027-04-20': 'SC', '2027-04-21': 'SC' })
    const id = await ask('JG', 'SC', ['2027-04-20'])
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject, m.text]), [['sc@test', 'Call schedule: JG asks you for Tue Apr 20',
      'JG asks you to give JG Tue Apr 20.\n\nThe link below opens it on the calendar, where you can confirm or decline it. Nothing changes until you confirm.']])
    await db.exec('delete from net.sent'); await confirm('SC', id)
    assert.deepEqual((await mail()).map((m) => [m.to, m.text]), [
      ['jg@test', "SC confirmed your swap: JG takes Tue Apr 20 from SC. It's on the schedule now."],
      ...['mw', 'pc', 'pd'].map((x) => [`${x}@test`, "JG and SC swapped: JG takes Tue Apr 20 from SC. It's on the schedule now."])])
    const no = await ask('JG', 'SC', ['2027-04-21']); await db.exec('delete from net.sent')
    await as('SC', 'respond_swap', { p_id: no, p_accept: false })
    assert.deepEqual((await mail()).map((m) => m.text), ['SC declined your swap: JG takes Wed Apr 21 from SC. Nothing changed on the schedule.'])
  })
  test('the asker is off that day: confirming takes that day off their time off', async () => {
    const v = await request('JG', 'no_call', '2027-04-20'); await approve('PC', v); await confirmDays({ '2027-04-20': 'SC' })
    await swap2('JG', 'SC', ['2027-04-20'])
    assert.equal(await onCall('2027-04-20'), 'JG')
    assert.deepEqual(await rows("select day from unavailable_days where day = '2027-04-20' and person_id = $1", [person.JG]), [])
  })
  async function swap2(from, to, take) { return confirm(to, await ask(from, to, take)) }
})

describe('Trades: one offer, both ways (#36)', () => {
  test('nothing moves until they confirm, then both sides move together, and one record shows both', async () => {
    await confirmDays({ '2027-04-20': 'JG', '2027-04-27': 'TC', '2027-04-28': 'TC' })
    const id = await offer('JG', 'TC', ['2027-04-20'], ['2027-04-27', '2027-04-28']) // one day for two is up to them
    assert.deepEqual(await Promise.all(['2027-04-20', '2027-04-27', '2027-04-28'].map(onCall)), ['JG', 'TC', 'TC'])
    await confirm('TC', id)
    assert.deepEqual(await Promise.all(['2027-04-20', '2027-04-27', '2027-04-28'].map(onCall)), ['TC', 'JG', 'JG'])
    assert.deepEqual(await rows('select status, give_days::text[] as give, take_days::text[] as take from swaps where id = $1', [id]),
      [{ status: 'confirmed', give: ['2027-04-20'], take: ['2027-04-27', '2027-04-28'] }])
  })
  test('declined, or one side changed hands since: neither side moves', async () => {
    await confirmDays({ '2027-04-20': 'JG', '2027-04-27': 'TC' })
    const no = await offer('JG', 'TC', ['2027-04-20'], ['2027-04-27']); await as('TC', 'respond_swap', { p_id: no, p_accept: false })
    assert.deepEqual(await Promise.all(['2027-04-20', '2027-04-27'].map(onCall)), ['JG', 'TC'])
    const late = await offer('JG', 'TC', ['2027-04-20'], ['2027-04-27']); await swap('TC', 'SC', ['2027-04-27'])
    await db.exec('savepoint s'); await refused(confirm('TC', late), /The schedule changed since this swap was proposed/); await db.exec('rollback to s')
    assert.deepEqual(await Promise.all(['2027-04-20', '2027-04-27'].map(onCall)), ['JG', 'SC'])
  })
  test('both are off on the day they take: only those days come off their time off', async () => {
    await approve('PC', await request('JG', 'no_call', '2027-04-27')); await approve('PC', await request('TC', 'no_call', '2027-04-20'))
    await confirmDays({ '2027-04-20': 'JG', '2027-04-27': 'TC' })
    const id = await offer('JG', 'TC', ['2027-04-20'], ['2027-04-27'])
    await db.exec('savepoint s'); await refused(confirm('TC', id), /You're approved for no call Tue Apr 20/); await db.exec('rollback to s')
    await confirm('TC', id, ['2027-04-20'])
    assert.deepEqual(await Promise.all(['2027-04-20', '2027-04-27'].map(onCall)), ['TC', 'JG'])
    assert.deepEqual([await daysOff('JG', 'no_call'), await daysOff('TC', 'no_call')], [[], []])
  })
  test('trading days inside a weekend a vacation blocks: the day given up is blocked again, the day taken opens', async () => {
    await approve('PD', await request('TC', 'vacation', '2027-04-12', '2027-04-16'))
    await confirmDays({ '2027-04-11': 'JG' }); await swap2('JG', 'TC', ['2027-04-11']) // TC took Sun Apr 11 on a blocked weekend
    await confirmDays({ '2027-04-10': 'JG' })
    const id = await offer('TC', 'JG', ['2027-04-11'], ['2027-04-10']); await confirm('JG', id)
    assert.deepEqual(await Promise.all(['2027-04-10', '2027-04-11'].map(onCall)), ['TC', 'JG'])
    const blocked = await daysOff('TC', 'blackout'); assert.ok(blocked.includes('2027-04-11')); assert.ok(!blocked.includes('2027-04-10'))
  })
  async function swap2(from, to, days) { return confirm(to, await offer(from, to, days), days) }
})

describe('Emails (#6)', () => {
  // Every email the action queued, oldest first, with the extras send-email uses.
  const mail = async () => rows("select body->>'to' as to, body->>'subject' as subject, body->>'text' as text, body->>'link' as link, body->>'reply_to' as reply_to, body->>'contact' as contact from net.sent order by id")
  const to = async () => (await mail()).map((m) => m.to)
  const fresh = () => db.exec('delete from net.sent')
  const decide = (who, id, approve, note) => as(who, 'decide_request', { p_id: id, p_approve: approve, ...(note && { p_note: note }) })

  test('a new request emails every scheduler who can decide it: who, what, the whole package, the note, the rule notes, when it was sent', async () => {
    const id = await as('JG', 'submit_request', { p_type: 'call', p_start: '2027-04-24', p_note: 'Conference the week after' })
    const sent = await mail()
    assert.deepEqual(sent.map((m) => m.to), ['mw@test', 'pc@test', 'pd@test'])
    for (const m of sent) {
      assert.equal(m.subject, 'Call schedule: JG asks for call Fri Apr 23 – Sun Apr 25')
      assert.match(m.text, /^JG asks for call: Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29\.\n\nJG's note: "Conference the week after"\n\nFits the rules\.\n\nSent \w{3} \w{3} \d{1,2} at \d{1,2}:\d\d [AP]M\.$/)
      assert.equal(m.link, `#request=${id}`); assert.equal(m.reply_to, 'jg@test'); assert.equal(m.contact, 'JG')
    }
  })
  test("the rule notes the scheduler would see are in the email", async () => {
    await request('SC', 'call', '2027-04-20'); await fresh()
    await request('JG', 'call', '2027-04-20')
    assert.match((await mail())[0].text, /\n\nApproving goes against these rules\. It's your call:\n• Others asked too: SC also asked for Tue Apr 20\.\n\nSent /)
  })
  test("a scheduler's own request emails the other two", async () => {
    await request('PC', 'no_call', '2027-04-20'); assert.deepEqual(await to(), ['mw@test', 'pd@test'])
    await fresh(); await request('MW', 'vacation', '2027-05-03', '2027-05-07'); assert.deepEqual(await to(), ['pc@test', 'pd@test'])
    assert.equal((await mail())[0].subject, 'Call schedule: MW asks for vacation Mon May 3 – Fri May 7')
  })
  test('approving or denying emails the requester right away, with the note, and nobody else', async () => {
    const id = await request('JG', 'call', '2027-04-20'); await fresh()
    await decide('PC', id, true, 'Thanks!')
    assert.deepEqual(await mail(), [{ to: 'jg@test', subject: 'Call schedule: PC approved your call request', text: 'PC approved your call request for Tue Apr 20.\n\nPC\'s note: "Thanks!"', link: `#request=${id}`, reply_to: 'pc@test', contact: 'PC' }])
    const no = await request('SC', 'vacation', '2027-06-07', '2027-06-08'); await fresh(); await decide('PD', no, false)
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject, m.text]), [['sc@test', 'Call schedule: PD denied your vacation request', 'PD denied your vacation request for Mon Jun 7 – Tue Jun 8.']])
  })
  test('overruling emails the requester (what changed, and who) and the scheduler who was overruled', async () => {
    const id = await request('JG', 'call', '2027-04-24'); await decide('PC', id, false); await fresh()
    await as('PD', 'overrule_request', { p_id: id, p_approve: true, p_note: 'We need the cover' })
    const [toJG, toPC] = await mail()
    assert.deepEqual([toJG.to, toJG.subject], ['jg@test', 'Call schedule: PD changed the decision on your call request'])
    assert.match(toJG.text, /^PD changed the decision on your call request for Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29\. PC had denied it; now it's approved, so those days are yours\.\n\nPD's note: "We need the cover"$/)
    assert.deepEqual([toPC.to, toPC.subject], ['pc@test', "Call schedule: PD overruled your decision on JG's call request"])
    assert.match(toPC.text, /^PD changed your decision on JG's call request .*\. You had denied it; now it's approved\./)
    await fresh(); await as('PD', 'overrule_request', { p_id: id, p_approve: false })
    assert.match((await mail())[0].text, /PD had approved it; now it's denied, and these days came off the schedule: Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29\.$/)
    assert.equal((await mail()).length, 1, 'PD changing their own decision emails only JG')
  })
  test('asking to withdraw an approved request emails the schedulers; releasing or keeping it emails the requester', async () => {
    const id = await request('JG', 'call', '2027-04-20'); await approve('PC', id); await fresh()
    await withdraw('JG', id)
    assert.deepEqual(await to(), ['mw@test', 'pc@test', 'pd@test'])
    assert.deepEqual([(await mail())[0].subject, (await mail())[0].link], ['Call schedule: JG asks to withdraw an approved call request', `#request=${id}`])
    await fresh(); await decide('MW', id, false)
    assert.deepEqual((await mail()).map((m) => [m.to, m.text]), [['jg@test', 'MW kept your call request for Tue Apr 20 as it is, so those days are still yours.']])
    await withdraw('JG', id); await fresh(); await decide('PD', id, true)
    assert.deepEqual((await mail()).map((m) => [m.to, m.text]), [['jg@test', 'PD released your call request for Tue Apr 20, as you asked. These days came off the schedule: Tue Apr 20.']])
  })
  test('taking back a request that is still waiting emails nobody', async () => {
    const id = await request('JG', 'call', '2027-04-20'); await fresh()
    await withdraw('JG', id); assert.deepEqual(await mail(), [])
  })
  test('swaps: offered and cancelled to the other person, confirmed or declined to whoever offered it, confirmed to the schedulers not in it', async () => {
    await confirmDays({ '2027-04-20': 'JG', '2027-04-21': 'JG', '2027-04-27': 'TC' })
    const one = await offer('JG', 'TC', ['2027-04-20'], ['2027-04-27'])
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject, m.reply_to]), [['tc@test', 'Call schedule: JG offers you a trade: Tue Apr 20 for your Tue Apr 27', 'jg@test']])
    assert.match((await mail())[0].text, /^JG asks you to take Tue Apr 20, and give JG Tue Apr 27 in return\./)
    await fresh(); await confirm('TC', one)
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject]), [['jg@test', 'Call schedule: TC confirmed your swap'], ['mw@test', 'Call schedule: JG and TC swapped'], ['pc@test', 'Call schedule: JG and TC swapped'], ['pd@test', 'Call schedule: JG and TC swapped']])
    assert.equal((await mail())[1].text, "JG and TC swapped: TC takes Tue Apr 20 from JG, and JG takes Tue Apr 27 from TC. It's on the schedule now.")
    const two = await offer('JG', 'PC', ['2027-04-21']); await fresh()
    await as('PC', 'respond_swap', { p_id: two, p_accept: false })
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject]), [['jg@test', 'Call schedule: PC declined your swap']])
    const three = await offer('JG', 'SC', ['2027-04-21']); await fresh()
    await as('JG', 'cancel_swap', { p_id: three })
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject]), [['sc@test', 'Call schedule: JG cancelled the swap']])
  })
  test('every swap email links to its offer, whoever it goes to, and none sends people to My requests (#75)', async () => {
    await confirmDays({ '2027-04-20': 'JG', '2027-04-21': 'JG', '2027-04-22': 'JG', '2027-04-27': 'TC' })
    const links = async (id, who) => {
      const sent = await mail(); assert.deepEqual(sent.map((m) => m.to), who); await fresh()
      for (const m of sent) { assert.equal(m.link, `#swap=${id}`, m.subject); assert.doesNotMatch(m.text, /My requests/) }
      return sent[0].text
    }
    const yes = await offer('JG', 'TC', ['2027-04-20'], ['2027-04-27'])
    assert.equal(await links(yes, ['tc@test']), 'JG asks you to take Tue Apr 20, and give JG Tue Apr 27 in return.\n\nThe link below opens it on the calendar, where you can confirm or decline it. Nothing changes until you confirm.')
    await confirm('TC', yes); await links(yes, ['jg@test', 'mw@test', 'pc@test', 'pd@test'])
    const no = await offer('JG', 'TC', ['2027-04-21']); await links(no, ['tc@test'])
    await as('TC', 'respond_swap', { p_id: no, p_accept: false }); await links(no, ['jg@test'])
    const gone = await offer('JG', 'TC', ['2027-04-22']); await links(gone, ['tc@test'])
    await as('JG', 'cancel_swap', { p_id: gone }); await links(gone, ['tc@test'])
  })
  test('the answer to an offer: only whoever made it can acknowledge it, once it is answered, and nothing else changes (#75)', async () => {
    await confirmDays({ '2027-04-20': 'JG', '2027-04-21': 'JG', '2027-04-27': 'TC' })
    const id = await offer('JG', 'TC', ['2027-04-20'], ['2027-04-27']); const ack = (who, what = id) => as(who, 'acknowledge_swap', { p_id: what }); const none = /There is no answer to a swap of yours to acknowledge/
    const row = async () => (await rows('select * from swaps where id = $1', [id]))[0]
    await refused(ack('JG'), none); await confirm('TC', id) // still waiting, then answered
    for (const who of ['TC', 'SC', 'PD', 'MW']) await refused(ack(who), none)
    const before = await row(); assert.equal(before.acknowledged_at, null); const held = await rows('select * from assignments order by day'); await fresh()
    await ack('JG'); const after = await row(); assert.ok(after.acknowledged_at); assert.deepEqual({ ...after, acknowledged_at: null }, before)
    assert.deepEqual(await rows('select * from assignments order by day'), held, 'the schedule'); assert.deepEqual(await mail(), [], 'nobody is emailed')
    await ack('JG'); assert.deepEqual((await row()).acknowledged_at, after.acknowledged_at, 'twice, say on two devices, is fine')
    const gone = await offer('JG', 'TC', ['2027-04-21']); await as('JG', 'cancel_swap', { p_id: gone }); await refused(ack('JG', gone), none)
  })
  test("nobody using the website can send the schedulers an email themselves, now that it can carry a link (#75)", async () => {
    await refused(as('JG', 'email_schedulers', { p_kind: 'others_swaps', p_subject: 'x', p_text: 'x' }), /permission denied/)
  })
  test("a swap between a scheduler and someone else tells only the schedulers who aren't in it", async () => {
    await confirmDays({ '2027-04-20': 'PC' })
    await swap('PC', 'JG', ['2027-04-20'])
    assert.deepEqual((await mail()).filter((m) => /swapped$/.test(m.subject)).map((m) => m.to), ['mw@test', 'pd@test'])
  })
  test('a new account request emails the schedulers; approving it emails the new person at the address they signed up with', async () => {
    await db.query(`insert into auth.users (email, raw_user_meta_data) values ('kim@work.test', '{"initials": "kl", "full_name": "Kim Lee"}')`)
    const sent = await mail()
    assert.deepEqual(sent.map((m) => [m.to, m.subject]), ['mw', 'pc', 'pd'].map((s) => [`${s}@test`, 'Call schedule: new account request from Kim Lee']))
    assert.equal(sent[0].text, 'Kim Lee signed up as KL with kim@work.test and is waiting for approval. Approve it, or deny it, on the Approvals page.')
    const [{ id }] = await rows("select id from account_requests where email = 'kim@work.test'")
    await fresh(); await as('PC', 'decide_account', { p_id: id, p_approve: true })
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject, m.text]), [['kim@work.test', 'Call schedule: your account is ready', "Your Call Schedule account is ready. You're KL on the schedule.\n\nSign in with kim@work.test and the password you chose."]])
  })
  test('denying an account request emails nobody', async () => {
    await db.query(`insert into auth.users (email) values ('nope@work.test')`)
    const [{ id }] = await rows("select id from account_requests where email = 'nope@work.test'"); await fresh()
    await as('PD', 'decide_account', { p_id: id, p_approve: false }); assert.deepEqual(await mail(), [])
  })
  test('unticking an email type in Settings stops that email, and nobody is emailed about their own action', async () => {
    await as('PD', 'update_my_notifications', { p_notify: { new_requests: false } })
    const id = await request('JG', 'call', '2027-04-20'); assert.deepEqual(await to(), ['mw@test', 'pc@test'])
    await as('JG', 'update_my_notifications', { p_notify: { decisions: false } })
    await fresh(); await approve('PC', id); assert.deepEqual(await mail(), [])
    for (const [who, keys] of [['MW', ['swaps']], ['PD', ['others_swaps']], ['PC', ['withdrawals', 'new_accounts']]]) {
      await as(who, 'update_my_notifications', { p_notify: Object.fromEntries(keys.map((k) => [k, false])) })
    }
    await confirmDays({ '2027-04-21': 'JG' }); await fresh()
    const s = await offer('JG', 'MW', ['2027-04-21']); assert.deepEqual(await mail(), [], 'MW switched off swaps')
    await confirm('MW', s); assert.deepEqual(await to(), ['jg@test', 'pc@test'], 'PD switched off swaps between other people')
    const w = await request('SC', 'call', '2027-04-22'); await approve('PD', w); await fresh(); await withdraw('SC', w)
    assert.deepEqual(await to(), ['mw@test', 'pd@test'])
    await fresh(); await db.query(`insert into auth.users (email) values ('new@work.test')`); assert.deepEqual(await to(), ['mw@test', 'pd@test'])
  })
  test('Reply reaches the person who caused the email, only if they allow it; the footer still names them', async () => {
    await as('JG', 'update_my_notifications', { p_notify: { replies: false } })
    await request('JG', 'call', '2027-04-20')
    assert.deepEqual((await mail()).map((m) => [m.reply_to, m.contact]), [[null, 'JG'], [null, 'JG'], [null, 'JG']])
    await fresh(); await request('SC', 'call', '2027-04-21')
    assert.deepEqual((await mail()).map((m) => m.reply_to), ['sc@test', 'sc@test', 'sc@test'])
  })
  test('the safety switch sends everything to MW, marked with who it was for, and with no reply-to', async () => {
    await db.exec("update email_safety set send_all_to = 'MW'")
    const id = await request('JG', 'call', '2027-04-20'); await approve('PC', id)
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject, m.reply_to]), [
      ['mw@test', '[for MW] Call schedule: JG asks for call Tue Apr 20', null],
      ['mw@test', '[for PC] Call schedule: JG asks for call Tue Apr 20', null],
      ['mw@test', '[for PD] Call schedule: JG asks for call Tue Apr 20', null],
      ['mw@test', '[for JG] Call schedule: PC approved your call request', null]])
  })
  test('the safety switch is on after the migrations', async () => {
    const fresh = await openDatabase({ emailSafety: true })
    try { assert.deepEqual((await fresh.query('select send_all_to from public.email_safety')).rows, [{ send_all_to: 'MW' }]) } finally { await fresh.close() }
  })
  test('a failed email never blocks or undoes an action: the problem is kept in email_problems', async () => {
    await db.exec("create or replace function public.send_email(p_to text, p_subject text, p_text text, p_extras jsonb) returns bigint language plpgsql as $$ begin raise exception 'Resend is down'; end $$")
    const id = await request('JG', 'call', '2027-04-20'); await approve('PC', id)
    assert.equal(await onCall('2027-04-20'), 'JG')
    assert.deepEqual(await rows('select subject, problem from email_problems order by id'), [
      ...['MW', 'PC', 'PD'].map(() => ({ subject: 'Call schedule: JG asks for call Tue Apr 20', problem: 'Resend is down' })),
      { subject: 'Call schedule: PC approved your call request', problem: 'Resend is down' }])
    await confirmDays({ '2027-04-21': 'JG' }); await swap('JG', 'TC', ['2027-04-21']); assert.equal(await onCall('2027-04-21'), 'TC')
    await saveMonth('PC', '2027-03', { '2027-03-10': 'TC' }) // and saving a month
  })
  test("someone with no email address isn't emailed, and nothing goes wrong", async () => {
    await db.exec("update people set email = null where initials = 'PD'")
    await request('JG', 'call', '2027-04-20'); assert.deepEqual(await to(), ['mw@test', 'pc@test'])
    assert.deepEqual(await rows('select * from email_problems'), [])
  })
  test("a call taker who isn't a scheduler can't read anyone else's email address or email settings", async () => {
    const look = async (who, sql) => {
      await db.exec('savepoint look'); await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user[who]]); await db.exec('set local role authenticated')
      try { return await rows(sql) } finally { await db.exec('rollback to savepoint look') }
    }
    await refused(look('JG', 'select email from people'), /permission denied/)
    await refused(look('JG', 'select notify from people'), /permission denied/)
    assert.equal((await look('JG', 'select id, initials, full_name, auth_user_id from people')).length, 6, 'everything else is still there')
    assert.equal((await look('JG', "select * from counts where year = 2027 and scope = 'actual'")).length, 6)
    assert.deepEqual((await as('JG', 'contact_details')).map((c) => c.email), ['jg@test'])
    assert.equal((await as('PC', 'contact_details')).length, 6)
    await db.exec("update people set full_name = 'Jo G' where initials = 'JG'") // a change to people, logged with the whole row
    assert.equal((await look('JG', "select * from audit_log where table_name = 'people'")).length, 0)
    assert.ok((await look('PD', "select * from audit_log where table_name = 'people'")).length > 0)
    assert.equal((await look('JG', 'select * from audit_log')).length, 0, 'the log itself is for the schedulers: its rows have the notes in them (#8)')
  })
})

describe('How an email looks (#6, #70)', () => {
  let sendEmail
  before(async () => { sendEmail = await openSendEmail() })
  after(() => sendEmail?.close())
  const unescaped = (html) => html.replace(/<br>/g, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')

  test('the practice outbox shows what send-email really sends: the paragraphs, each kind of link, each footer', async () => {
    const request = '#request=00000000-0000-4000-8000-000000000001', swap = '#swap=00000000-0000-4000-8000-000000000002'
    const months = Array.from({ length: 12 }, (_, i) => ({ link: `#month=2027-${String(i + 1).padStart(2, '0')}` }))
    const footers = [{ reply_to: 'pc@test.org', contact: 'PC' }, { reply_to: 'pc@test.org' }, { contact: 'PC' }]
    for (const extras of [{}, { link: request }, { link: swap }, ...months, ...footers, { link: request, ...footers[0] }]) {
      const body = { to: 'jg@test.org', subject: 'Call schedule: a check', text: ' So far for February:\n1. Call Fri Feb 26\n2. No call Tue Feb 9\n \nTC & SC said "after < before > now".\n\nThe end. ', ...extras }
      const look = emailLook(body), real = await sendEmail.send(body), what = JSON.stringify(extras)
      const html = [...real.html.matchAll(/<p>(.*?)<\/p>/gs)].map((m) => m[1])
      const [, url, linkText] = html.at(-2).match(/^<a href="(.*)">(.*)<\/a>$/)
      assert.deepEqual(look, { paragraphs: html.slice(0, -2).map(unescaped), url, linkText, footer: unescaped(html.at(-1)) }, what)
      assert.ok(real.text.endsWith(`\n\n${look.linkText}: ${look.url}\n\n${look.footer}`), `the plain-text version, ${what}`)
    }
  })
  test('send-email takes the link the database really puts in a swap email, and refuses anything that only looks like one (#75)', async () => {
    await confirmDays({ '2027-04-20': 'JG' }); const id = await offer('JG', 'SC', ['2027-04-20'])
    const body = { ...(await rows('select body from net.sent order by id desc limit 1'))[0].body, to: 'sc@test.org', reply_to: 'jg@test.org' } // the practice addresses (sc@test) aren't real enough for it
    assert.match((await sendEmail.send(body)).html, new RegExp(`<a href="https://call\\.orangeteelabs\\.com/#swap=${id}">Open it on the calendar</a>`))
    for (const link of ['#swap=', '#swap=1', `#swap=${id}x`, `#swaps=${id}`, `https://example.com/#swap=${id}`]) {
      await refused(sendEmail.send({ ...body, link }), /send-email said 400: link must be #request=<id>, #swap=<id> or #month=<YYYY-MM>/)
    }
  })
})

describe('Reminder emails on the 10th and the 15th (#7)', () => {
  const mail = async () => rows("select body->>'to' as to, body->>'subject' as subject, body->>'text' as text, body->>'link' as link, body->>'reply_to' as reply_to from net.sent order by id")
  const to = async () => (await mail()).map((m) => m.to.split('@')[0].toUpperCase())
  const fresh = () => db.exec('delete from net.sent')
  // The hourly job, on this day at this hour, in Central time. Nobody is signed in when it runs.
  const nobody = () => db.exec("select set_config('request.jwt.claim.sub', '', true)")
  const job = async (day, hour = 7) => { await nobody(); await itIs(day); await db.query('select send_reminders($1)', [hour]) }
  const mailTo = async (who) => (await mail()).find((m) => m.to === `${who.toLowerCase()}@test`)
  const remindersWentOut = () => db.exec("insert into reminders_sent select 'reminder_10th', '2027-02-01', id from people on conflict do nothing")
  // A waiting request for the round-up, sent at a time we choose so the text is always the same.
  const waiting = async (who, type, start, end, sentAt) => { const id = await request(who, type, start, end); await db.query('update requests set created_at = $2 where id = $1', [id, sentAt]); await fresh(); return id }
  const EVERYONE = ['JG', 'MW', 'PC', 'PD', 'SC', 'TC']
  const confirmMonth = (month) => db.query("insert into assignments (day, person_id, source) select x, $2, 'confirmed' from unnest(month_days($1)) x on conflict (day) do update set source = 'confirmed'", [month, person.TC])

  test('the job runs every hour', async () =>
    assert.deepEqual(await rows('select * from cron.job'), [{ jobname: 'reminders', schedule: '0 * * * *', command: 'select public.send_reminders()' }]))

  test('7 AM means Central time, in winter and in summer', async () => {
    const hour = async (at) => (await rows('select local_hour($1) as h', [at]))[0].h
    assert.equal(await hour('2027-01-10T13:00Z'), 7); assert.equal(await hour('2027-01-10T12:59Z'), 6)
    assert.equal(await hour('2027-07-10T12:00Z'), 7); assert.equal(await hour('2027-07-10T11:59Z'), 6)
  })

  test('on the 10th, from 7 AM, every call taker gets the reminder once, on a Sunday too', async () => {
    await job('2027-01-09', 23); await job('2027-01-10', 6); assert.deepEqual(await to(), [])
    await job('2027-01-10'); assert.deepEqual(await to(), EVERYONE)
    for (const h of [7, 8, 23]) await job('2027-01-10', h)
    await job('2027-01-11'); await job('2027-01-14')
    assert.equal((await mail()).length, 6, 'nobody gets it twice')
    for (const m of await mail()) {
      assert.equal(m.subject, 'Call schedule: February requests are due Fri Jan 15')
      assert.equal(m.link, '#month=2027-02'); assert.equal(m.reply_to, null)
    }
    assert.equal((await mailTo('TC')).text, `Call and no-call requests for February 2027 close at the end of Fri Jan 15. A weekend that starts in February counts as February.

Vacation has no deadline, but ask by then if you can, because the schedule is made around it.

You haven't asked for anything in February yet. If any days work for you, there's nothing to do.`)
  })

  test('the reminder says what you have so far: one thing is a line, more are a numbered list', async () => {
    await request('JG', 'call', '2027-02-26')
    await approve('PC', await request('JG', 'no_call', '2027-02-09'))
    await request('JG', 'vacation', '2027-02-17')
    await deny('PC', await request('JG', 'no_call', '2027-02-23')) // not theirs, so not listed
    await request('JG', 'no_call', '2027-03-09') // another month's
    await fresh(); await job('2027-01-10')
    assert.match((await mailTo('JG')).text, /\n\nSo far for February:\n1\. No call Tue Feb 9: approved\n2\. Vacation Wed Feb 17: waiting for a decision\n3\. Call Mon Feb 22, Fri Feb 26 – Sun Feb 28, Thu Mar 4: waiting for a decision$/)
    assert.match((await mailTo('SC')).text, /\n\nSo far for February:\nOn call Mon Feb 8, Fri Feb 12 – Mon Feb 15, Thu Feb 18$/) // the holiday sign-up
  })

  test('approved call is listed once, as call you are on, with each package on its own line; asking to withdraw it shows too', async () => {
    const id = await request('SC', 'call', '2027-02-26'); await approve('PC', id)
    await fresh(); await job('2027-01-10')
    assert.match((await mailTo('SC')).text, /So far for February:\n1\. On call Mon Feb 8, Fri Feb 12 – Mon Feb 15, Thu Feb 18\n2\. On call Mon Feb 22, Fri Feb 26 – Sun Feb 28, Thu Mar 4$/)
    await withdraw('SC', id); await db.exec('delete from reminders_sent'); await fresh(); await job('2027-01-10')
    assert.match((await mailTo('SC')).text, /\n3\. Withdraw call Mon Feb 22, Fri Feb 26 – Sun Feb 28, Thu Mar 4: waiting for a decision$/)
  })

  test('on the 15th, PC, PD and MW get everything still waiting: the month being made first, then later ones', async () => {
    await waiting('JG', 'call', '2027-02-26', null, '2027-01-08T02:12Z')
    const first = await waiting('JG', 'vacation', '2027-02-17', '2027-02-17', '2027-01-08T13:30Z')
    await waiting('TC', 'no_call', '2027-02-23', null, '2027-01-12T12:40Z')
    const pcs = await waiting('PC', 'vacation', '2027-03-15', '2027-03-19', '2027-01-11T15:05Z')
    await remindersWentOut()
    await job('2027-01-15', 6); assert.deepEqual(await to(), [])
    await job('2027-01-15'); await job('2027-01-15', 8); await job('2027-01-16')
    assert.deepEqual(await to(), ['MW', 'PC', 'PD'])
    const pd = await mailTo('PD')
    assert.equal(pd.subject, 'Call schedule: 3 requests to decide for February, 1 for later')
    assert.equal(pd.link, `#request=${first}`)
    assert.equal(pd.text, `Waiting for February. The month can't be saved until each one is decided:
1. JG: vacation Wed Feb 17. Sent Fri Jan 8 at 7:30 AM.
2. JG: call Mon Feb 22, Fri Feb 26 – Sun Feb 28, Thu Mar 4. Sent Thu Jan 7 at 8:12 PM.
3. TC: no call Tue Feb 23. Sent Tue Jan 12 at 6:40 AM.

Later months:
PC: vacation Mon Mar 15 – Fri Mar 19. Sent Mon Jan 11 at 9:05 AM.

Requests for February stay open until the end of today. Anything new still emails you right away.`)
    assert.match((await mailTo('PC')).text, /at 9:05 AM\. Yours, so another scheduler decides\./)
    // with only your own waiting, the link opens the month instead of a request you can't decide
    await db.query('delete from requests where id <> $1', [pcs]); await db.exec("delete from reminders_sent where kind = 'roundup_15th'"); await fresh(); await job('2027-01-15')
    assert.equal((await mailTo('PC')).link, '#month=2027-02'); assert.equal((await mailTo('MW')).link, `#request=${pcs}`)
    assert.equal((await mailTo('MW')).subject, 'Call schedule: 1 request to decide, none for February')
  })

  test('the requests listed for the month are exactly the ones Save month stops for', async () => {
    await request('JG', 'vacation', '2027-03-01') // a Monday off blocks Feb 27–28, so it holds up February
    await request('TC', 'vacation', '2027-03-02') // a Tuesday off doesn't
    await fresh(); await remindersWentOut(); await job('2027-01-15')
    const { text } = await mailTo('MW')
    assert.match(text, /until it's decided:\nJG: vacation Mon Mar 1\. [^\n]*\n\nLater months:\nTC: vacation Tue Mar 2\./)
    await refused(saveMonth('MW', '2027-02'), /These requests need a decision first:\n• JG: vacation Mon Mar 1$/)
  })

  test('an approved request someone asks to withdraw is on the list', async () => {
    const id = await request('JG', 'call', '2027-02-23'); await approve('PC', id); await withdraw('JG', id)
    await fresh(); await remindersWentOut(); await job('2027-01-15')
    assert.match((await mailTo('PD')).text, /JG: withdraw call Tue Feb 23\.\n/)
  })

  test('nothing waiting: a short all clear, which also says if the month is already saved', async () => {
    await job('2027-01-15'); const pc = (await mail()).filter((m) => m.to === 'pc@test').at(-1)
    assert.equal(pc.subject, 'Call schedule: nothing is waiting for February'); assert.equal(pc.link, '#month=2027-02')
    assert.equal(pc.text, 'Nothing is waiting for February, so the month is ready to build.\n\nRequests for February stay open until the end of today. Anything new still emails you right away.')
    await confirmMonth('2027-02-01'); await db.exec('delete from reminders_sent'); await fresh(); await job('2027-01-15')
    assert.match((await mailTo('PC')).text, /^Nothing is waiting for February, and its schedule is already saved\./)
  })

  test('the reminder is skipped once the month is saved, and for people who have left or have not started', async () => {
    await db.exec("update people set active_to = '2027-01-31' where initials = 'TC'; update people set active_from = '2027-03-01' where initials = 'SC'")
    await job('2027-01-10'); assert.deepEqual(await to(), ['JG', 'MW', 'PC', 'PD'])
    await db.exec('delete from reminders_sent'); await fresh(); await confirmMonth('2027-02-01')
    await job('2027-01-10'); assert.deepEqual(await to(), [])
  })

  test('a missed run catches up: the reminder until requests close, the round-up for five days', async () => {
    await db.exec('savepoint start')
    const back = () => db.exec('rollback to savepoint start')
    await job('2027-01-12'); assert.deepEqual(await to(), EVERYONE); await back()
    await job('2027-01-15'); assert.equal((await mail()).length, 9, 'both, on the last day'); await back()
    await job('2027-01-20'); assert.deepEqual(await to(), ['MW', 'PC', 'PD'], 'no reminder after requests close')
    assert.match((await mailTo('PC')).text, /Requests for February closed at the end of Fri Jan 15\.$/); await back()
    await job('2027-01-21'); assert.deepEqual(await to(), [])
  })

  test('if the deadline day changes, both move with it', async () => {
    await db.exec('update settings set request_deadline_day = 8')
    await job('2027-01-02'); assert.deepEqual(await to(), [])
    await job('2027-01-03'); assert.deepEqual(await to(), EVERYONE); assert.match((await mail())[0].subject, /February requests are due Fri Jan 8$/)
    await fresh(); await job('2027-01-08'); assert.deepEqual(await to(), ['MW', 'PC', 'PD'])
    await db.exec('update settings set request_deadline_day = 3; delete from reminders_sent'); await fresh()
    await job('2027-02-26'); assert.deepEqual(await to(), EVERYONE); assert.match((await mail())[0].subject, /April requests are due Wed Mar 3$/)
  })

  test('across the new year, and every month of 2027: one reminder each and one round-up per scheduler', async () => {
    await db.exec("select set_config('test.today', '2026-12-31', true)")
    for (let t = Date.parse('2027-01-01'); t <= Date.parse('2027-12-31'); t += 864e5) await job(new Date(t).toISOString().slice(0, 10))
    const got = await rows('select kind, month::text, count(*)::int as n from reminders_sent group by 1, 2 order by 1, 2')
    const months = [...Array.from({ length: 11 }, (_, i) => `2027-${String(i + 2).padStart(2, '0')}-01`), '2028-01-01']
    assert.deepEqual(got, [...months.map((month) => ({ kind: 'reminder_10th', month, n: 6 })), ...months.map((month) => ({ kind: 'roundup_15th', month, n: 3 }))])
    assert.deepEqual(await rows('select * from email_problems'), [])
  })

  test('unticking either one in Settings stops it, and ticking it again later does not send an old one', async () => {
    await as('JG', 'update_my_notifications', { p_notify: { reminder_10th: false } }); await as('PC', 'update_my_notifications', { p_notify: { roundup_15th: false, new_requests: false } })
    await as('MW', 'update_my_notifications', { p_notify: { new_requests: false } })
    await job('2027-01-10'); assert.deepEqual(await to(), ['MW', 'PC', 'PD', 'SC', 'TC'])
    await as('JG', 'update_my_notifications', { p_notify: {} }); await fresh(); await job('2027-01-11'); assert.deepEqual(await to(), [])
    await job('2027-01-15'); assert.deepEqual(await to(), ['MW', 'PD'], 'and PC gets no round-up')
    assert.doesNotMatch((await mailTo('MW')).text, /still emails you/, "MW gets no email for each new request, so it doesn't say so")
  })

  test('someone without a sign-in gets both, with how to sign up; signing up with that address links them right away', async () => {
    await db.exec("update people set auth_user_id = null where initials in ('JG', 'PC')")
    await job('2027-01-10')
    const line = (who) => `\n\nYou don't have a sign-in yet. Open the link, choose "Create an account" and use this email address. That links you to ${who} right away.`
    assert.ok((await mailTo('JG')).text.endsWith(line('JG'))); assert.doesNotMatch((await mailTo('SC')).text, /sign-in/)
    await fresh(); await job('2027-01-15'); assert.ok((await mailTo('PC')).text.endsWith(line('PC'))); assert.doesNotMatch((await mailTo('PD')).text, /sign-in/)
    await db.exec("update people set email = 'JG@home.test' where initials = 'JG'; insert into auth.users (email) values ('jg@home.test')")
    assert.equal((await rows("select auth_user_id is not null as linked from people where initials = 'JG'"))[0].linked, true)
  })

  test('with the safety switch on, every copy goes to MW, marked with who it was for, and counts as sent', async () => {
    await db.exec("update email_safety set send_all_to = 'MW'")
    await job('2027-01-10')
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject]), EVERYONE.map((p) => ['mw@test', `[for ${p}] Call schedule: February requests are due Fri Jan 15`]))
    await db.exec('update email_safety set send_all_to = null'); await fresh(); await job('2027-01-11'); assert.deepEqual(await to(), [])
  })

  test("one person's email failing is kept in email_problems and doesn't stop the others", async () => {
    await db.exec("alter function send_email(text, text, text, jsonb) rename to really_send")
    await db.exec("create function send_email(p_to text, p_subject text, p_text text, p_extras jsonb) returns bigint language plpgsql as $$ begin if p_to = 'jg@test' then raise exception 'Bad address'; end if; return public.really_send(p_to, p_subject, p_text, p_extras); end $$")
    await job('2027-01-10'); assert.deepEqual(await to(), ['MW', 'PC', 'PD', 'SC', 'TC'])
    assert.deepEqual(await rows('select problem from email_problems'), [{ problem: 'Bad address' }])
    assert.deepEqual(await rows('select p.initials from reminders_sent r join people p on p.id = person_id where not emailed'), [{ initials: 'JG' }])
  })

  test('a test on any day emails only MW, whatever Settings say, and does not count as the real one', async () => {
    const say = async (which) => (await rows('select test_reminder($1) as s', [which]))[0].s
    await as('MW', 'update_my_notifications', { p_notify: { reminder_10th: false, roundup_15th: false } })
    await nobody(); await itIs('2026-12-23')
    assert.equal(await say('10th'), 'Sent MW a test of the email for February 2027. Nobody else was emailed.'); await say('15th')
    assert.deepEqual((await mail()).map((m) => [m.to, m.subject]), [['mw@test', '[test] Call schedule: February requests are due Fri Jan 15'], ['mw@test', '[test] Call schedule: nothing is waiting for February']])
    assert.match((await mail())[1].text, /stay open until the end of Fri Jan 15\./)
    assert.deepEqual(await rows('select * from reminders_sent'), [])
    await db.exec('savepoint bad'); await refused(say('12th'), /Say which one: '10th' or '15th'\./); await db.exec('rollback to savepoint bad')
  })
})

describe('The calendar feed for phones (#10)', () => {
  const NOTICE = 'This calendar link was turned off. Get a new one in Settings.'
  let calendar
  before(async () => { calendar = await openCalendar(db) })
  const link = (who) => as(who, 'my_calendar_link', { p_make: true })
  const at = (secret) => `http://supabase.test/calendar/${secret}.ics`
  // What a calendar app gets from a link, read by a real calendar reader: ['2027-04-24 On call', ...], in order.
  const read = async (secret) => {
    const res = await calendar(at(secret)); assert.equal(res.status, 200)
    return new ICAL.Component(ICAL.parse(await res.text())).getAllSubcomponents('vevent').map((e) => new ICAL.Event(e)).map((e) => `${e.startDate} ${e.summary}`)
  }
  const feed = async (who) => read(await link(who))
  const has = async (who, day) => (await feed(who)).filter((e) => e.startsWith(day)).map((e) => e.slice(11))

  // Something of every kind, for several people: used by the first two checks.
  async function busyYear() {
    await approve('PC', await request('JG', 'call', '2027-04-24')); await request('SC', 'call', '2027-05-15')
    await approve('PD', await request('TC', 'vacation', '2027-04-12', '2027-04-16')); await request('TC', 'vacation', '2027-07-06', '2027-07-07')
    await approve('PC', await request('SC', 'no_call', '2027-04-20')); await request('PD', 'no_call', '2027-04-21')
    await withdraw('JG', await request('JG', 'call', '2027-03-10')); await deny('PC', await request('JG', 'call', '2027-03-16'))
    await withdraw('MW', await request('MW', 'vacation', '2027-08-04').then(async (id) => { await approve('PC', id); return id }))
    await swap('JG', 'TC', ['2027-04-25']); await request('PC', 'vacation', '2027-09-14')
    await as('PC', 'save_draft', { p_month: '2027-02-01', p_days: { '2027-02-02': person.PC } })
  }
  test('it matches the app for all six people: who is on call, who is on vacation, and the red tags that are waiting', async () => {
    await busyYear() // and the rest of 2026 is in there too, days that have passed included
    // The same lists the calendar draws from (src/App.jsx, CalendarPage.jsx).
    const assignments = Object.fromEntries((await rows('select day::text, person_id, source, request_id from assignments')).map((a) => [a.day, a]))
    const unavailable = await rows('select day::text, person_id, reason, request_id from unavailable_days')
    const requests = await rows('select id, person_id, type, status, days::text[] as days from requests')
    const seen = new Set()
    for (const who of Object.keys(person)) {
      const mine = (x) => x.person_id === person[who]
      const app = [
        ...Object.values(assignments).filter(mine).map((a) => `${a.day} On call`),
        ...unavailable.filter((u) => mine(u) && u.reason === 'vacation').map((u) => `${u.day} Vacation`),
        ...requests.filter((r) => mine(r) && r.status === 'pending' && r.type !== 'no_call')
          .flatMap((r) => r.days.filter((d) => !daysGivenUp({ assignments, unavailable }, r).includes(d)).map((d) => `${d} Asked: ${r.type}`)),
      ].filter((e) => e >= '2026-12-16').sort()
      assert.deepEqual((await feed(who)).sort(), app, who); assert.ok(app.length > 0, who)
      for (const e of app) seen.add(e.slice(11))
    }
    assert.deepEqual([...seen].sort(), ['Asked: call', 'Asked: vacation', 'On call', 'Vacation'], 'every kind was in it')
  })
  test('each entry is one whole day marked free, with nothing in the file but the date and the words', async () => {
    await busyYear(); await db.exec("update requests set note = 'Family trip', decision_note = 'Enjoy'; update people set full_name = 'Robin B'")
    const allowed = ['uid', 'dtstamp', 'dtstart', 'dtend', 'summary', 'transp', 'x-microsoft-cdo-busystatus']
    for (const who of Object.keys(person)) {
      const res = await calendar(at(await link(who))); const text = await res.text()
      assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8'); assert.match(res.headers.get('cache-control'), /no-store/)
      assert.doesNotMatch(text, /Family|Enjoy|Robin|@test|\b(TC|SC|JG|PC|PD|MW)\b|[0-9a-f]{8}-/); assert.doesNotMatch(text, /[^\r]\n/, 'lines end the way calendar files should')
      for (const line of text.split('\r\n')) assert.ok(line.length <= 75, line)
      const events = new ICAL.Component(ICAL.parse(text)).getAllSubcomponents('vevent')
      assert.equal(new Set(events.map((e) => e.getFirstPropertyValue('uid'))).size, events.length, 'no two entries share an id')
      for (const e of events) {
        assert.deepEqual(e.getAllProperties().map((p) => p.name), allowed); assert.equal(e.getFirstPropertyValue('transp'), 'TRANSPARENT')
        const { startDate, duration } = new ICAL.Event(e); assert.ok(startDate.isDate); assert.equal(duration.toSeconds(), 86400)
      }
    }
  })
  test('a request from asking to approved to released: asked, on call before the month is saved, on call until it is released, then gone', async () => {
    const id = await request('JG', 'call', '2027-04-20'); assert.deepEqual(await has('JG', '2027-04-20'), ['Asked: call'])
    await approve('PC', id); assert.deepEqual(await has('JG', '2027-04-20'), ['On call'])
    await withdraw('JG', id); assert.deepEqual(await has('JG', '2027-04-20'), ['On call'], 'still theirs while it waits')
    await approve('PC', id); assert.deepEqual(await has('JG', '2027-04-20'), [])
    await deny('PC', await request('JG', 'call', '2027-04-21')); assert.deepEqual(await has('JG', '2027-04-21'), [])
  })
  test('a waiting request is on all its days, like its red tag, even one someone else has taken since', async () => {
    await request('JG', 'call', '2027-04-24'); await confirmDays({ '2027-04-19': 'SC' })
    for (const d of await pkg('2027-04-24')) assert.deepEqual(await has('JG', d), ['Asked: call'], d)
    assert.deepEqual(await has('SC', '2027-04-19'), ['On call'])
  })
  test('vacation: on it until a day given back is released, or a scheduler takes it back; the weekends it blocks are never on it', async () => {
    const id = await request('TC', 'vacation', '2027-04-12', '2027-04-16'); assert.deepEqual(await has('TC', '2027-04-16'), ['Asked: vacation']); await approve('PD', id)
    const day = await giveBack('TC', id, '2027-04-13'); assert.deepEqual(await has('TC', '2027-04-13'), ['Vacation']); await approve('PC', day); assert.deepEqual(await has('TC', '2027-04-13'), [])
    await as('PC', 'take_back_vacation', { p_person: person.TC, p_days: ['2027-04-16'] })
    assert.deepEqual((await feed('TC')).filter((e) => /2027-04-(09|1\d)/.test(e)), ['2027-04-12 Vacation', '2027-04-14 Vacation', '2027-04-15 Vacation'])
    assert.ok((await daysOff('TC', 'blackout')).length > 0)
  })
  test('withdrawing a call and asking for vacation that day shows both', async () => {
    const id = await request('JG', 'call', '2027-04-20'); await approve('PC', id); await withdraw('JG', id); await request('JG', 'vacation', '2027-04-20')
    assert.deepEqual(await has('JG', '2027-04-20'), ['Asked: vacation', 'On call'])
  })
  test("a swap: an offer changes nothing, and once it's confirmed the day is on the other person's phone", async () => {
    await confirmDays({ '2027-04-24': 'JG' }); const id = await offer('JG', 'TC', ['2027-04-24'])
    assert.deepEqual([await has('JG', '2027-04-24'), await has('TC', '2027-04-24')], [['On call'], []])
    await confirm('TC', id); assert.deepEqual([await has('JG', '2027-04-24'), await has('TC', '2027-04-24')], [[], ['On call']])
  })
  test('a draft is never on it; saving the month moves an approved day to whoever got it', async () => {
    await itIs('2027-01-15'); await approve('PC', await request('SC', 'call', '2027-02-09')); const draft = { '2027-02-09': person.JG }
    await as('PC', 'save_draft', { p_month: '2027-02-01', p_days: draft }); assert.deepEqual([await has('SC', '2027-02-09'), await has('JG', '2027-02-09')], [['On call'], []])
    await saveMonth('PC', '2027-02', { '2027-02-09': 'JG' }); assert.deepEqual([await has('SC', '2027-02-09'), await has('JG', '2027-02-09')], [[], ['On call']])
  })
  test('from today on: yesterday is off the phone, today is still there', async () => {
    await confirmDays({ '2027-01-16': 'SC', '2027-01-17': 'SC' })
    await itIs('2027-01-16'); assert.deepEqual(await has('SC', '2027-01-16'), ['On call'])
    await itIs('2027-01-17'); assert.deepEqual([await has('SC', '2027-01-16'), await has('SC', '2027-01-17')], [[], ['On call']])
  })
  test('a link that works with nothing coming up is an empty calendar, not the notice', async () => {
    await db.query('delete from assignments where person_id = $1 and day >= public.today_local()', [person.TC]); assert.deepEqual(await feed('TC'), [])
  })
  test('nobody has a link until they ask; then it is 64 random characters, the same one every time, and only theirs', async () => {
    assert.equal(await as('JG', 'my_calendar_link'), null); assert.equal((await rows('select 1 from calendar_links')).length, 0)
    const jg = await link('JG'); assert.match(jg, /^[0-9a-f]{64}$/); assert.equal(await link('JG'), jg); assert.equal(await as('JG', 'my_calendar_link'), jg)
    assert.equal(await as('SC', 'my_calendar_link'), null); assert.notEqual(await link('SC'), jg)
  })
  test('a reset, wrong or missing link shows only the notice, today; the new link has the days', async () => {
    const old = await link('JG'), days = await read(old); assert.ok(days.length > 1)
    const now = await as('JG', 'reset_calendar_link'); assert.match(now, /^[0-9a-f]{64}$/); assert.notEqual(now, old)
    for (const wrong of [old, 'nope', '', now.toUpperCase() + 'x', now.slice(0, 63), "' or 1=1 --", '%00%ff']) assert.deepEqual(await read(wrong), [`2026-12-16 ${NOTICE}`], wrong)
    assert.deepEqual(await read(now), days); await refused(as('SC', 'reset_calendar_link'), /don't have a calendar link/)
    assert.equal(await as('SC', 'my_calendar_link'), null)
  })
  test('someone who leaves: the link works through their last day, shows the notice the day after, and no new one can be made', async () => {
    const tc = await link('TC'); await db.exec("update people set active_to = '2027-01-31' where initials in ('TC', 'SC')")
    await confirmDays({ '2027-01-31': 'TC' }); await itIs('2027-01-31'); assert.equal((await read(tc))[0], '2027-01-31 On call')
    await itIs('2027-02-01'); assert.deepEqual(await read(tc), [`2027-02-01 ${NOTICE}`]); await refused(link('SC'), /Your last day on the schedule was Sun Jan 31/)
    assert.deepEqual(await read(await as('TC', 'reset_calendar_link')), [`2027-02-01 ${NOTICE}`], 'a reset is no way around it')
  })
  test('removing a person removes their link', async () => {
    const { rows: [zz] } = await db.query("insert into auth.users (email, raw_user_meta_data) values ('zz@test', '{\"initials\":\"ZZ\"}') returning id")
    const [{ id }] = await rows("select id from account_requests where initials = 'ZZ'"); await refused(callAs(db, zz.id, 'my_calendar_link', { p_make: true }), /not linked/)
    await as('PC', 'decide_account', { p_id: id, p_approve: true }); const secret = await callAs(db, zz.id, 'my_calendar_link', { p_make: true }); assert.deepEqual(await read(secret), [])
    await db.exec("delete from people where initials = 'ZZ'"); assert.deepEqual(await read(secret), [`2026-12-16 ${NOTICE}`]); assert.equal((await rows('select 1 from calendar_links')).length, 0)
  })
  test('if something fails on our side it is an error, never a calendar', async (t) => {
    t.mock.method(console, 'error', () => {})
    const failures = { 'an error': () => Response.json({ message: 'no' }, { status: 500 }), 'nothing at all': () => { throw new Error('unreachable') }, null: () => Response.json(null),
      'not a list': () => Response.json({}), 'a web page': () => new Response('<html>'), 'a kind it does not know': () => Response.json([{ day: '2027-04-24', kind: 'no_call' }]), 'no date': () => Response.json([{ day: null, kind: 'call' }]) }
    for (const [what, answer] of Object.entries(failures)) {
      const res = await (await openCalendar(db, answer))(at('a'.repeat(64))); assert.equal(res.status, 500, what); assert.doesNotMatch(await res.text(), /VCALENDAR/, what)
    }
    for (const { arguments: said } of console.error.mock.calls) assert.doesNotMatch(String(said[1]?.stack ?? said), /a{64}/, 'the link is never in our own logs')
    assert.equal((await calendar(new Request(at('x'), { method: 'POST' }))).status, 405); const head = await calendar(new Request(at('x'), { method: 'HEAD' })); assert.deepEqual([head.status, await head.text()], [200, ''])
  })
  test('the secret is never in the log, and no website role can read the table or the days behind a link', async () => {
    const old = await link('JG'), now = await as('JG', 'reset_calendar_link'); await db.query('delete from calendar_links where person_id = $1', [person.JG]); const sc = await link('SC')
    for (const s of [old, now, sc]) assert.equal((await rows('select 1 from audit_log where old_row::text like $1 or new_row::text like $1', [`%${s}%`])).length, 0)
    assert.deepEqual(await rows("select tgname from pg_trigger where tgrelid = 'calendar_links'::regclass and not tgisinternal"), [], 'no log trigger, ever')
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('savepoint peek'); await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user.MW]); await db.exec(`set local role ${role}`)
      await refused(db.query('select * from calendar_links'), /permission denied/); await db.exec('rollback to savepoint peek')
    }
    await refused(as('MW', 'calendar_days', { p_secret: sc }), /permission denied/); await refused(callAs(db, null, 'calendar_days', { p_secret: sc }), /permission denied/); await refused(callAs(db, null, 'my_calendar_link'), /permission denied/)
    assert.deepEqual([...new Set((await callAs(db, null, 'calendar_days', { p_secret: sc }, 'service_role')).flatMap(Object.keys))].sort(), ['day', 'kind'])
  })
})

// The app talks about call takers, schedulers and the chair, and never names someone's job by their initials (#88). Initials
// that record who did something ("Approved by PD") are put together from the data, so they're never in the code.
describe('One set of names for people (#88)', () => {
  const OLD = /\b(PC|PD|MW)\b|call schedulers?\b|vacation schedulers?\b|\badmins?\b/i
  // The words in some code: its quotes, less those that are only the name of a role.
  const quoted = (code) => (code.match(/'(?:[^']|'')*'/g) ?? []).filter((q) => q !== "'admin'")

  test('no message from the database, emails included, uses the old words', async () => {
    const found = (await rows("select proname, prosrc from pg_proc where pronamespace = 'public'::regnamespace and proname <> 'test_reminder'")) // that one is only for the SQL editor
      .flatMap(({ proname, prosrc }) => quoted(prosrc.replace(/--.*$/gm, '')).filter((q) => OLD.test(q)).map((q) => `${proname}: ${q}`))
    assert.deepEqual(found, [])
    assert.ok(quoted("raise exception 'Only PD can''t'; x = 'admin'").every((q) => OLD.test(q)), 'and this check would notice')
  })
  test("nothing on screen, in the emails' look or in the sign-up emails does either", async () => {
    const at = (p) => new URL(`../${p}`, import.meta.url)
    const files = [...readdirSync(at('src'), { recursive: true }).filter((f) => /\.jsx?$/.test(f) && !f.endsWith('PracticeBar.jsx')).map((f) => `src/${f.replaceAll('\\', '/')}`),
      'supabase/functions/send-email/index.ts', 'supabase/functions/calendar/index.ts', ...readdirSync(at('supabase/templates')).map((f) => `supabase/templates/${f}`)]
    assert.ok(files.length > 40)
    for (const file of files) {
      let text = readFileSync(at(file), 'utf8')
      if (!file.endsWith('.html')) text = (await transformWithEsbuild(text, file, { sourcemap: false })).code.replace(/"admin"|\badmin:/g, '') // drops the comments, and here the role's name
      assert.doesNotMatch(text, OLD, file)
    }
  })
  test('the History page says someone was made a scheduler or the chair', () => {
    const said = (role) => historyCards([{ id: 1, at: '2026-12-16T12:00:00Z', by: 'm', table: 'user_roles', action: 'INSERT', key: 'j', role }], { peopleById: { m: { initials: 'MW' }, j: { initials: 'JG' } } })[0].steps[0].text
    assert.deepEqual(['call_scheduler', 'admin', 'vacation_scheduler'].map(said), ['MW made JG a scheduler', 'MW made JG a scheduler', 'MW made JG the chair'])
  })
})

test("the practice copy's January fits the rules, fills the month, and moves nobody (#92)", async () => {
  assert.deepEqual((await saveJanuary(db)).moved, []) // save_month refuses a month that breaks a rule or has an open day
  const { rows } = await db.query("select a.day::text, p.initials, a.source from assignments a join people p on p.id = a.person_id where a.day = any (month_days('2027-01-01')) order by a.day")
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.day, r.initials])), JANUARY); assert.ok(rows.every((r) => r.source === 'confirmed'))
})

describe('What the demo page starts with (#96)', () => {
  const onCall = async (month) => Object.fromEntries((await rows('select a.day::text, p.initials from assignments a join people p on p.id = a.person_id where a.day = any (month_days($1)) order by a.day', [month])).map((r) => [r.day, r.initials]))
  test('February fits the rules, fills the month, and takes no holiday sign-up from anyone', async () => {
    await itIs(DEMO_TODAY); const signedUp = await onCall('2027-02-01')
    const { january, february } = await setUpDemo(db) // save_month refuses a month that breaks a rule or has an open day
    assert.deepEqual([january.moved, february.moved], [[], []]); assert.deepEqual(await onCall('2027-02-01'), FEBRUARY); assert.deepEqual(await onCall('2027-01-01'), JANUARY)
    assert.ok(Object.keys(signedUp).length > 0); for (const [day, who] of Object.entries(signedUp)) assert.equal(FEBRUARY[day], who, day)
  })
  test("three approved vacations, MW's request, PC's draft with 11 days open, and JG's day offered to two people", async () => {
    await itIs(DEMO_TODAY); await setUpDemo(db)
    const asked = await rows("select p.initials as who, r.type, r.status, r.days::text[] as days from requests r join people p on p.id = r.person_id order by r.days[1], p.initials")
    assert.deepEqual(asked.filter((r) => r.type === 'vacation').map((r) => [r.who, r.days]), VACATIONS); assert.ok(asked.filter((r) => r.type === 'vacation').every((r) => r.status === 'approved'))
    assert.deepEqual(asked.filter((r) => r.type !== 'vacation'), [{ who: 'MW', type: 'call', status: 'pending', days: ['2027-03-09'] }])
    const [draft, ...others] = await rows('select p.initials as who, d.month::text, d.days from month_drafts d join people p on p.id = d.person_id'); assert.deepEqual(others, [])
    assert.deepEqual([draft.who, draft.month, draft.days], ['PC', '2027-03-01', Object.fromEntries(Object.entries(MARCH_DRAFT).map(([d, who]) => [d, person[who]]))])
    const has = await onCall('2027-03-01'); const open = (await rows("select x::text as day from unnest(month_days('2027-03-01')) x order by x")).map((r) => r.day).filter((d) => !MARCH_DRAFT[d] && !has[d])
    assert.deepEqual(open, ['2027-03-09', '2027-03-10', ...await pkg('2027-03-19'), ...await pkg('2027-03-26')].sort()); assert.equal(open.length, 12) // 11, and the one MW asked for
    assert.deepEqual(await rows("select f.initials as from, t.initials as to, s.give_days::text[] as give, s.take_days::text[] as take, s.status from swaps s join people f on f.id = s.from_person join people t on t.id = s.to_person order by 2"),
      ['SC', 'TC'].map((to) => ({ from: 'JG', to, give: ['2027-02-23'], take: [], status: 'proposed' })))
  })
  test('without 2026, nobody has a day in it, the log says nothing about it, and the past is still closed', async () => {
    const copy = await openDatabase({ without2026: true })
    try {
      const { rows: [n] } = await copy.query("select (select count(*)::int from assignments where day < '2027-01-01') as days, (select count(*)::int from audit_log where row_key like '2026-%' and table_name = 'assignments') as log, (select count(*)::int from assignments) as rest")
      assert.equal(n.days, 0); assert.equal(n.log, 0); assert.equal(n.rest, (await rows("select 1 from assignments where day >= '2027-01-01'")).length)
      await copy.query("select set_config('test.today', '2027-02-01', false)"); await assert.rejects(copy.query("delete from assignments where day = '2027-01-01'"), /What's past is past/)
    } finally { await copy.close() }
  })
})

describe('What the How to page says (#88)', () => {
  const texts = (t) => [...t.steps.flatMap((s) => [...saidIn(s), s.alt]), ...(t.tips ?? []), t.example ?? '', ...(t.more ?? []).map((m) => m.text)]
  test('every "why" is a rule on the Rules page, and every task has a check that follows it', () => {
    const followed = readFileSync(new URL('./app.test.js', import.meta.url), 'utf8')
    for (const t of TASKS) {
      for (const id of t.why ?? []) assert.ok(RULES.some((r) => r.id === id), `${t.title}: ${id}`)
      assert.ok(followed.includes(`checkTask('${t.id}'`), `${t.title} has no checkTask in app.test.js`)
    }
    assert.equal(new Set(TASKS.map((t) => t.id)).size, TASKS.length)
  })
  test('the people in it are made up, its dates fall on the days it says, and its stars and brackets come in pairs', () => {
    let dates = 0
    for (const text of TASKS.flatMap(texts)) {
      assert.doesNotMatch(text, /\b(JG|SC|TC|PC|PD|MW)\b/, text)
      assert.equal(text.split('**').length % 2, 1, text); assert.equal(text.split('{').length, text.split('}').length, text)
      for (const [, weekday, date] of text.matchAll(/\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun) ((?:Apr|May|Jun) \d+)/g)) { dates++; assert.equal(new Date(`${date}, 2027`).toLocaleDateString('en-US', { weekday: 'short' }), weekday, text) }
    }
    assert.ok(dates > 10)
  })
  test('every step is short and has a picture for both screens, taken when the step had the names it has now', () => {
    const taken = JSON.parse(readFileSync(new URL('./support/how-to-pictures.json', import.meta.url), 'utf8'))
    const names = Object.fromEntries(TASKS.map((t) => [t.id, t.steps.map((s) => saidIn(s).flatMap(namesIn))]))
    for (const [id, steps] of Object.entries(names)) assert.deepEqual(taken[id], steps, `the steps of "${id}" changed after their pictures were taken. Run: npm run pictures -- ${id}`)
    const files = TASKS.flatMap((t) => t.steps.flatMap((_, i) => SCREENS.map((screen) => pictureOf(t.id, i + 1, screen).split('/')[1])))
    assert.deepEqual(readdirSync(new URL('../public/how-to/', import.meta.url)).sort(), files.sort(), 'a picture for each step, and none left over')
    for (const s of TASKS.flatMap((t) => t.steps)) { assert.ok(s.say.length <= 90 && (s.also ?? '').length <= 90, s.say); assert.ok(s.alt.length > 20 && !s.alt.includes('**'), s.say) }
  })
})

describe('Getting in', () => {
  test("someone who isn't signed in can't do anything", async () => {
    for (const [fn, args] of [['submit_request', { p_type: 'call', p_start: '2027-04-20' }], ['save_month', { p_month: '2027-04-01', p_days: {} }], ['save_draft', { p_month: '2027-04-01', p_days: {} }], ['give_back_day', { p_id: person.JG, p_day: '2027-04-20' }], ['overrule_request', { p_id: person.JG, p_approve: true }]]) {
      await refused(callAs(db, null, fn, args), /permission denied/)
    }
  })
  test('every table has its access rules on', async () =>
    assert.deepEqual(await rows("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity"), []))
  test("the functions that skip the checks can't be called from the website", async () => {
    for (const fn of ['grant_request', 'release_request', 'notes_for', 'request_days', 'request_clash', 'live_days', 'refresh_blocked_weekends', 'split_request', 'taken_back_request', 'weekends_opened', 'days_being_released', 'newly_blocked', 'vacation_days', 'send_email', 'email_person', 'email_schedulers', 'email_new_request', 'local_hour', 'next_open_month', 'month_is_saved', 'numbered', 'sign_up_line', 'month_so_far', 'email_reminder', 'email_roundup', 'send_month_reminder', 'send_reminders', 'test_reminder', 'calendar_days']) {
      const found = await rows("select has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute') as open from pg_proc where proname = $1", [fn])
      assert.ok(found.length > 0, fn)
      for (const { open } of found) assert.equal(open, false, fn) // send_email has two forms
    }
  })
  test("a signed-in call taker can't change the schedule directly", async () => {
    await db.exec('savepoint direct')
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user.JG]); await db.exec('set local role authenticated')
    await refused(db.query("insert into assignments (day, person_id, source) values ('2027-04-20', $1, 'confirmed')", [person.JG]), /row-level security/)
    await db.exec('rollback to savepoint direct')
  })
})

// Each example on the Rules page is acted out here, so the page can't say something the app doesn't do. AA is JG, BB is SC, CC is TC.
describe('The Rules page (#9)', () => {
  let example
  beforeEach(async () => {
    const holidays = Object.fromEntries((await rows('select observed_date::text as d, name, rule from holidays')).map((h) => [h.d, h]))
    const settings = Object.fromEntries((await rows('select * from settings')).map((x) => [x.year, x]))
    example = (n) => RULES.find((r) => r.n === n).example({ holidays, settings })
  })
  // The days an example tags with these words, e.g. 'AA call'.
  const tagged = ({ marks }, words) => Object.keys(marks).filter((d) => marks[d].some(([, who, what]) => `${who} ${what}`.trim() === words)).sort()
  const holds = async (who) => (await rows("select day::text from assignments where person_id = $1 and day between '2027-04-01' and '2027-04-30' order by day", [person[who]])).map((r) => r.day)
  const week = ['2027-04-12', '2027-04-16']

  test('13 rules in three areas; every tagged day shows; nobody real is named', () => {
    assert.deepEqual(AREAS.map((a) => [a.name, a.rules.length]), [['Call and no call', 6], ['Vacation', 5], ['Everything', 2]])
    assert.equal(new Set(RULES.map((r) => r.id)).size, 13)
    for (const r of RULES) {
      const ex = example(r.n), shown = exampleWeeks(ex).flat()
      assert.equal(new Date(`${ex.from}T12:00`).getDay(), 0, `rule ${r.n} starts on a Sunday`)
      assert.ok(Object.keys(ex.marks).length && Object.keys(ex.marks).every((d) => shown.includes(d)), `rule ${r.n} shows every day it tags`)
      assert.doesNotMatch(`${r.title} ${r.text} ${ex.says}`, /\b(JG|MW|PC|PD|SC|TC)\b|undefined|NaN/, `rule ${r.n}`)
    }
  })
  test('1: a weekend package, and what no call covers', async () => {
    const id = await request('JG', 'call', '2027-04-16')
    assert.deepEqual(tagged(example(1), 'AA call'), await covers(id))
    assert.deepEqual(await covers(await request('SC', 'no_call', '2027-04-16')), ['2027-04-16', '2027-04-17', '2027-04-18'])
    assert.match(example(1).says, /Mon Apr 12, Fri Apr 16 – Sun Apr 18 and Thu Apr 22: 5 days in all.*covers only Fri Apr 16 – Sun Apr 18\./)
  })
  test('2: a Monday holiday joins its weekend', async () => {
    assert.deepEqual(tagged(example(2), 'AA call'), await pkg('2027-07-05'))
    assert.match(example(2).says, /6 days in all/)
  })
  test('3: off the day after a call, and a Thursday call closes the weekend', async () => {
    const closed = async (d) => (await rows('select array(select unnest(post_call_days($1))::text) as days', [d]))[0].days
    assert.deepEqual(tagged(example(3), 'AA off'), await closed('2027-04-13'))
    assert.deepEqual(tagged(example(3), 'BB off'), await closed('2027-04-15'))
    await refused(saveMonth('PC', '2027-04', { '2027-04-13': 'JG', '2027-04-14': 'JG' }), /post-call/)
  })
  test('4: call can be asked for on the last day shown, and not the day after', async () => {
    const [last] = tagged(example(4), 'last day to ask'), [wanted] = tagged(example(4), 'AA call')
    assert.equal(last, '2027-03-15')
    await itIs('2027-03-16'); await refused(request('JG', 'call', wanted), /closed on Mar 15/)
    await itIs(last); await request('JG', 'call', wanted)
  })
  test('5: the days left open are the ones no weekend package takes', async () => {
    const ex = example(5)
    for (const [friday, who] of [['2027-04-09', 'SC'], ['2027-04-16', 'JG'], ['2027-04-23', 'TC']]) await approve('PC', await request(who, 'call', friday))
    for (const d of exampleWeeks(ex).flat()) {
      assert.equal(ex.marks[d].map(([, who, what]) => who || what).join(), { JG: 'AA', SC: 'BB', TC: 'CC' }[await onCall(d)] ?? 'open', d)
    }
    await approve('PD', await request('PC', 'no_call', '2027-04-13'))
    await refused(saveMonth('PC', '2027-04', { '2027-04-13': 'PC' }), /no call/)
  })
  test('6: one day of a weekend swapped, with no scheduler, on the day itself; the credit is split', async () => {
    await approve('PC', await request('JG', 'call', '2027-04-16'))
    const before = { JG: await counts('JG'), SC: await counts('SC') }
    await itIs('2027-04-17'); await swap('JG', 'SC', ['2027-04-17'])
    assert.deepEqual(tagged(example(6), 'AA call'), await holds('JG')); assert.deepEqual(tagged(example(6), 'BB call'), await holds('SC'))
    const change = async (who) => Math.round(((await counts(who)).weekends - before[who].weekends) * 100) / 100
    assert.equal(await change('SC'), 0.33); assert.equal(await change('JG'), -0.33) // AA keeps two thirds
  })
  test('7: vacation can be asked for after the deadline, on days with a gap', async () => {
    const ex = example(7), days = tagged(ex, 'AA vacation')
    await itIs(tagged(ex, 'AA asks')[0])
    await refused(request('JG', 'call', days[0]), /closed on Mar 15/); assert.match(ex.says, /closed on Mon Mar 15/)
    assert.deepEqual(await covers(await as('JG', 'submit_request', { p_type: 'vacation', p_days: days })), days)
  })
  test('8: a vacation Monday and Friday cover the weekends next to them', async () => {
    await approve('PD', await request('JG', 'vacation', ...week))
    assert.deepEqual(tagged(example(8), 'AA vacation'), await daysOff('JG', 'vacation'))
    assert.deepEqual(tagged(example(8), 'AA no call'), await daysOff('JG', 'blackout'))
  })
  test('9: vacation waits until the call in it is swapped', async () => {
    const [day] = tagged(example(9), 'AA call'); await confirmDays({ [day]: 'JG' })
    await refused(request('JG', 'vacation', ...week), /on call Tue Apr 13\. Swap that call/)
    await swap('JG', 'SC', [day]); await request('JG', 'vacation', ...week)
  })
  test('10: the week in the example can be saved around the vacation, and nobody can be put on call in it', async () => {
    await approve('PD', await request('JG', 'vacation', ...week))
    const real = { BB: 'SC', CC: 'TC' }
    const days = Object.fromEntries(Object.entries(example(10).marks).flatMap(([d, tags]) => tags.filter(([look]) => look === 'call').map(([, who]) => [d, real[who]])))
    assert.equal(Object.keys(days).length, 7)
    await refused(saveMonth('PC', '2027-04', { ...days, '2027-04-14': 'JG' }), /vacation/)
    await saveMonth('PC', '2027-04', days)
    for (const [d, who] of Object.entries(days)) assert.equal(await onCall(d), who)
    const before = (await sent()).length
    await as('PC', 'take_back_vacation', { p_person: person.JG, p_days: ['2027-04-14'] }) // and if it changes, they're emailed
    assert.ok((await sent()).slice(before).some((m) => m.to === 'jg@test'))
  })
  test('11: a day given back stays off until released, and then opens the weekend it covered', async () => {
    const ex = example(11), [day] = tagged(ex, 'AA gives back')
    const id = await request('JG', 'vacation', ...week); await approve('PD', id)
    const had = await daysOff('JG', 'blackout')
    await giveBack('JG', id, day); assert.ok((await daysOff('JG', 'vacation')).includes(day))
    const [asked] = await rows("select id from requests where status = 'withdrawal_pending'"); await approve('PD', asked.id)
    assert.deepEqual(await daysOff('JG', 'vacation'), tagged(ex, 'AA vacation'))
    const still = await daysOff('JG', 'blackout')
    assert.deepEqual(still, tagged(ex, 'AA no call')); assert.deepEqual(had.filter((d) => !still.includes(d)), tagged(ex, 'opens'))
  })
  test('12: two people ask for one day; any scheduler decides, never their own; the chair has the last word; both are emailed', async () => {
    const [day] = Object.keys(example(12).marks)
    const [a, b] = [await request('JG', 'call', day), await request('SC', 'call', day)]
    const before = (await sent()).length
    await approve('PC', a); await deny('PD', b); assert.equal(await onCall(day), 'JG')
    assert.deepEqual((await sent()).slice(before).map((m) => m.to).sort(), ['jg@test', 'sc@test'])
    const vacation = await request('TC', 'vacation', '2027-04-20'); await approve('PC', vacation) // any scheduler can
    const own = await request('PC', 'call', '2027-04-21'); await assert.rejects(approve('PC', own)); await approve('PD', own)
    await overrule('PD', a, 'denied'); assert.equal(await onCall(day), null)
    await refused(overrule('MW', a, 'approved'), /The chair made this decision, and the chair's decision is final/)
  })
  test('13: the numbers in the example are the ones the counts show', async () => {
    const days = tagged(example(13), 'AA call'); assert.deepEqual(days, await pkg('2027-06-18'))
    await db.query('delete from assignments where day = any($1::date[])', [days]); const before = await counts('JG')
    await confirmDays(Object.fromEntries(days.map((d) => [d, 'JG']))); const after = await counts('JG')
    const [weekdays, weekends, holidays, total] = ['weekdays', 'weekends', 'holidays', 'total'].map((k) => Math.round((after[k] - before[k]) * 100) / 100)
    assert.deepEqual([weekdays, weekends, holidays, total], [2, 1, 1, 5])
    assert.match(example(13).says, /That's 2 weekdays, 1 weekend and 1 holiday\. The total is 5 days/)
  })
})

// Needs two connections at once, so it only runs against a real Postgres server (as on GitHub).
test('taking a call in a swap at the very moment your vacation is approved: never both', { skip: !process.env.TEST_DATABASE_URL && 'runs on GitHub' }, async (t) => {
  const [a, b] = [await db.connect(), await db.connect()]
  t.after(() => Promise.all([a.end(), b.end()])) // pass or fail, or the run would never finish
  const run = async (c, who, fn, args) => {
    await c.query('begin')
    const worked = await callAs({ exec: (q) => c.query(q), query: (q, v) => c.query(q, v) }, user[who], fn, args).then(() => 1, () => 0)
    await new Promise((r) => setTimeout(r, 40)) // hold on a moment, so the other one is in the middle of its checks
    await c.query('commit')
    return worked
  }
  for (let round = 0; round < 8; round++) {
    await confirmDays({ '2027-08-18': 'SC' })
    const swapId = await offer('SC', 'JG', ['2027-08-18'])
    const vacationId = await request('JG', 'vacation', '2027-08-16', '2027-08-20')
    await db.exec('commit')
    const both = [() => run(a, 'PD', 'decide_request', { p_id: vacationId, p_approve: true }), () => run(b, 'JG', 'respond_swap', { p_id: swapId, p_accept: true })]
    if (round % 2) both.reverse()
    const worked = await Promise.all(both.map((go) => go()))
    await nobodyOnCallWhileOff()
    assert.equal(worked[0] + worked[1], 1, 'one goes through and the other is refused')
    // These were really saved, so take them out for real, and hand the next round (or check) a fresh start.
    await db.query('delete from requests where id = $1', [vacationId])
    await db.exec("delete from assignments where day = '2027-08-18'; begin")
  }
})

// Also needs two connections: the job overlapping with itself, or with someone running it by hand.
test('two runs of the reminders at the same moment send each email once (#7)', { skip: !process.env.TEST_DATABASE_URL && 'runs on GitHub' }, async (t) => {
  const [a, b] = [await db.connect(), await db.connect()]
  t.after(() => Promise.all([a.end(), b.end()]))
  await db.exec('delete from net.sent; commit; begin') // left by the check before, which saves for real
  const run = async (c) => {
    await c.query('begin'); await c.query("select set_config('test.today', '2027-01-10', true)"); await c.query('select send_reminders(7)')
    await new Promise((r) => setTimeout(r, 40)); await c.query('commit')
  }
  await Promise.all([run(a), run(b)])
  const got = await rows("select body->>'to' as to from net.sent order by 1")
  await db.exec('delete from net.sent; delete from reminders_sent; commit; begin') // really sent, so clear them for real
  assert.deepEqual(got.map((m) => m.to), ['jg', 'mw', 'pc', 'pd', 'sc', 'tc'].map((p) => `${p}@test`))
})

// Known bugs: each one describes what the app should do, and passes for as long as it doesn't do it yet.
// Fixing the bug turns its check red, as a reminder to change `knownBug('#24', ` to `test(` so it guards the fix.
const knownBug = (issue, name, check) => test(`${issue}, not fixed yet: ${name}`, async () => {
  const fixed = await check().then(() => true, () => false)
  assert.ok(!fixed, `${issue} looks fixed. In tests/rules.test.js, change knownBug('${issue}', ...) to test(...) so this rule is checked from now on.`)
})
// None are known right now. To add one: describe('Known bugs', () => { knownBug('#NN', 'what it should do', async () => { ... }) })

// The history goes by what was done in one action, and every row of an action has the same time. The checks above each run
// as one action, so these have a database of their own, where every action is saved for real.
describe('The history (#8)', () => {
  let h, uid, pid, data
  const all = async (sql, args) => (await h.query(sql, args)).rows
  const act = async (who, fn, args) => { // one action, in its own transaction, with a time of its own
    await new Promise((r) => setTimeout(r, 3)); await h.exec('begin')
    try { const got = await callAs(h, uid[who], fn, args); await h.exec('commit'); return got } catch (e) { await h.exec('rollback'); throw e }
  }
  const ask = (who, type, days, note) => act(who, 'submit_request', { p_type: type, ...(type === 'vacation' ? { p_days: days } : { p_start: days }), ...(note && { p_note: note }) })
  const say = (who, id, yes, note) => act(who, 'decide_request', { p_id: id, p_approve: yes, ...(note && { p_note: note }) })
  const cards = async (who, month) => { const got = historyCards(await act(who, 'history', month ? { p_month: `${month}-01` } : {}), data); return month ? cardsIn(got, month) : got }
  const steps = (list, title) => list.filter((c) => c.title === title).flatMap((c) => c.steps.map((x) => x.text))
  const today = (d) => h.query("select set_config('test.today', $1, false)", [d])
  const WEEKEND = '2027-04-23'
  beforeEach(async () => {
    h = await openDatabase()
    const people = await all('select id, initials, auth_user_id from people')
    uid = Object.fromEntries(people.map((p) => [p.initials, p.auth_user_id])); pid = Object.fromEntries(people.map((p) => [p.initials, p.id]))
    data = { peopleById: Object.fromEntries(people.map((p) => [p.id, p])) }
  })
  afterEach(() => h.close())

  test('one card per request, in the order people asked, with its steps oldest first, and whoever asked for the same days', async () => {
    const jg = await ask('JG', 'call', WEEKEND); const sc = await ask('SC', 'call', WEEKEND); await ask('TC', 'vacation', ['2027-04-19'])
    await say('PC', jg, true); await say('PC', sc, false)
    const swap = await act('JG', 'propose_swap', { p_to: pid.TC, p_give: ['2027-04-24'] }); await act('TC', 'respond_swap', { p_id: swap, p_accept: true })
    const list = await cards('MW', '2027-04')
    assert.deepEqual(list.map((c) => [c.title, c.status]), [['JG asked for call', 'approved'], ['SC asked for call', 'denied'], ['TC asked for vacation', 'pending']])
    assert.deepEqual(steps(list, 'JG asked for call'), ['JG asked', 'PC approved it', 'JG asked TC to take Sat Apr 24', "TC confirmed JG's swap. Now TC has Sat Apr 24"])
    assert.deepEqual(list[0].days, ['2027-04-19', '2027-04-23', '2027-04-24', '2027-04-25', '2027-04-29'])
    assert.match(list[0].others[0].text, /^SC asked for the same days on .+, after JG\. PC denied it\.$/); assert.match(list[1].others[0].text, /^JG asked for the same days on .+, before SC\. PC approved it\.$/)
    assert.deepEqual([list[0].others.length, list[2].others.length], [1, 0], "time off doesn't compete with call")
    assert.deepEqual(cardsFor(list, { person: pid.SC }).map((c) => c.title), ['SC asked for call']); assert.deepEqual(cardsFor(list, { kind: 'swap' }).map((c) => c.title), ['JG asked for call'])
    assert.deepEqual(dayTrail(list, '2027-04-24').map((s) => s.text), ['JG asked for call', 'SC asked for call', "PC approved JG's call request", "PC denied SC's call request", 'JG asked TC to take Sat Apr 24', "TC confirmed JG's swap. Now TC has Sat Apr 24"])
    assert.deepEqual(dayTrail(list, '2027-04-23').map((s) => s.text), ['JG asked for call', 'SC asked for call', "PC approved JG's call request", "PC denied SC's call request"], "the swap wasn't about Friday")
  })
  test("a request that came after the decision, or was taken back before this one, didn't get in its way", async () => {
    const jg = await ask('JG', 'no_call', '2027-04-20'); await act('JG', 'withdraw_request', { p_id: jg })
    const sc = await ask('SC', 'no_call', '2027-04-20'); await say('PC', sc, true); await ask('TC', 'vacation', ['2027-04-20', '2027-04-21'])
    const [a, b, c] = await cards('JG', '2027-04')
    assert.deepEqual([a.others, b.others], [[], []]); assert.deepEqual(steps([a], a.title), ['JG asked', 'JG took the request back']); assert.equal(a.status, 'withdrawn')
    assert.match(c.others[0].text, /^SC asked for no call on Tue Apr 20 too, on .+, before TC\. PC approved it\.$/)
  })
  test('a month is the days asked for: a weekend that runs into May is in both, whenever it was decided', async () => {
    const id = await ask('JG', 'call', '2027-04-30'); await say('PC', id, true) // Mon Apr 26, Fri Apr 30 – Sun May 2, Thu May 6
    for (const m of ['2027-04', '2027-05']) assert.deepEqual(steps(await cards('SC', m), 'JG asked for call'), ['JG asked', 'PC approved it'], m)
    assert.deepEqual(steps(await cards('SC', '2026-12'), 'JG asked for call'), [])
  })
  test('overruling, and withdrawing: every decision stays, and it says which days came off', async () => {
    const mw = await ask('MW', 'no_call', '2027-04-06'); await say('PC', mw, true); await act('PD', 'overrule_request', { p_id: mw, p_approve: false }); await act('PD', 'overrule_request', { p_id: mw, p_approve: true })
    await h.query("insert into assignments (day, person_id, source) values ('2027-04-19', $1, 'confirmed')", [pid.JG])
    const jg = await ask('JG', 'call', WEEKEND); await say('PC', jg, true); await act('JG', 'withdraw_request', { p_id: jg }); await say('PC', jg, false); await act('JG', 'withdraw_request', { p_id: jg }); await say('PC', jg, true)
    const list = await cards('TC', '2027-04')
    assert.deepEqual(steps(list, 'MW asked for no call'), ['MW asked', 'PC approved it', 'PD overruled PC and denied it', 'PD changed the decision and approved it'])
    assert.deepEqual(steps(list, 'JG asked for call'), ['JG asked', 'PC approved it', 'JG asked to withdraw it', 'PC kept it as it was', 'JG asked to withdraw it',
      'PC released it. Only Fri Apr 23 – Sun Apr 25, Thu Apr 29 came off the schedule'])
    assert.deepEqual(steps(list, 'A change to the schedule'), ['A fix in the database put JG on Mon Apr 19'])
  })
  test('one vacation is one card, however many days are given back, taken back, put back or worked', async () => {
    const id = await ask('TC', 'vacation', ['2027-04-12', '2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16']); await say('PD', id, true)
    await act('TC', 'give_back_day', { p_id: id, p_day: '2027-04-13' })
    const [{ id: part }] = await all("select id from requests where status = 'withdrawal_pending'"); await say('PC', part, true)
    await act('PC', 'take_back_vacation', { p_person: pid.TC, p_days: ['2027-04-14', '2027-04-16'] }); await act('PD', 'put_back_vacation', { p_person: pid.TC, p_days: ['2027-04-16'] })
    await h.query("insert into assignments (day, person_id, source) values ('2027-04-15', $1, 'confirmed')", [pid.SC])
    const swap = await act('SC', 'propose_swap', { p_to: pid.TC, p_give: ['2027-04-15'] }); await act('TC', 'respond_swap', { p_id: swap, p_accept: true, p_give_up: ['2027-04-15'] })
    const list = await cards('JG', '2027-04')
    assert.deepEqual(steps(list, 'TC asked for vacation'), ['TC asked', 'PD approved it', 'TC asked to give back Tue Apr 13', 'PC released Tue Apr 13', 'PC took back Wed Apr 14, Fri Apr 16', 'PD put back Fri Apr 16',
      'TC is no longer off Thu Apr 15, because of a call taken in a swap'])
    assert.equal(list.filter((c) => c.kind === 'vacation').length, 1); assert.equal(list.flatMap((c) => c.steps).filter((s) => /Apr (9|10|11|17|18)/.test(s.text)).length, 0, 'blocked weekends are left out')
    assert.deepEqual(steps(list, 'SC offered TC a swap'), ['SC asked TC to take Thu Apr 15', "TC confirmed SC's swap. Now TC has Thu Apr 15"], 'a day that came from no request has a card of its own')
    assert.deepEqual(dayTrail(list, '2027-04-13').map((s) => s.text), ['TC asked for vacation', "PD approved TC's vacation request", 'TC asked to give back Tue Apr 13 of the vacation', "PC released TC's vacation"])
  })
  test('a swap: trades, declined and cancelled offers are there for everyone, and a click on Acknowledge is not', async () => {
    await h.query("insert into assignments (day, person_id, source) values ('2027-04-20', $1, 'confirmed'), ('2027-04-22', $2, 'confirmed')", [pid.JG, pid.SC])
    const offer = () => act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-04-20'], p_take: ['2027-04-22'] })
    const no = await offer(); await act('SC', 'respond_swap', { p_id: no, p_accept: false }); await act('JG', 'acknowledge_swap', { p_id: no }); await act('JG', 'cancel_swap', { p_id: await offer() })
    const list = (await cards('TC', '2027-04')).filter((c) => c.kind === 'swap')
    assert.deepEqual(list.map((c) => [c.status, c.steps.map((s) => s.text)]), [
      ['declined', ['JG offered SC a trade: SC takes Tue Apr 20, and JG takes Thu Apr 22', "SC declined JG's trade"]],
      ['cancelled', ['JG offered SC a trade: SC takes Tue Apr 20, and JG takes Thu Apr 22', 'JG cancelled the offer to SC']]])
  })
  test('a saved month is one card: how many days were filled in, who lost one, and nothing for a day it only confirmed', async () => {
    const id = await ask('JG', 'call', '2027-02-26'); await say('PC', id, true); await today('2027-01-15')
    await act('PC', 'save_month', { p_month: '2027-02-01', p_days: await fillMonth(h, '2027-02-01', { '2027-02-27': pid.TC }) })
    const list = await cards('SC', '2027-02'); const n = (await all("select changed from month_saves"))[0].changed
    assert.deepEqual(steps(list, 'February 2027 schedule'), [`PC saved it: ${n - 1} open days filled in. Sat Feb 27 went from JG to TC`])
    assert.deepEqual(steps(list, 'JG asked for call'), ['JG asked', 'PC approved it', 'PC gave Sat Feb 27 to TC when saving February 2027'])
    assert.equal(dayTrail(list, '2027-02-27').at(-1).text, 'PC saved February 2027, with TC on this day'); assert.equal(dayTrail(list, '2027-02-27').length, 3, 'the save is there once')
    assert.deepEqual(dayTrail(list, '2027-02-13').map((s) => s.text), ['Loaded with the 2027 holiday sign-up, with SC on this day'], 'SC had it already')
    // Thu Mar 4 goes with February, so its trail in March says so, and February's card isn't in March.
    const march = historyCards(await act('SC', 'history', { p_month: '2027-03-01' }), data)
    assert.match(dayTrail(march, '2027-03-04').at(-1).text, /^PC approved JG's call request$/); assert.equal(cardsIn(march, '2027-03').filter((c) => c.month).length, 0)
  })
  test('2026 and the holiday sign-up: one card each, and a line on each day', async () => {
    assert.deepEqual(steps(await cards('JG', '2026-06'), '2026 schedule'), ['Loaded into the app: 365 days'])
    assert.deepEqual(dayTrail(await cards('JG', '2026-12'), '2026-12-01').map((s) => s.text), ['Loaded with the 2026 schedule, with JG on this day'])
    assert.deepEqual(steps(await cards('JG'), '2027 holiday sign-up'), ['Loaded into the app: 40 days', 'Loaded into the app: 6 days'])
    assert.equal((await cards('JG')).filter((c) => c.title === '2026 schedule').length, 1)
  })
  test('January 2027, entered on the old Enter schedule page before #32, says who entered it', async () => {
    await h.exec('begin'); await h.query("select set_config('request.jwt.claim.sub', $1, true)", [uid.MW])
    await h.query("insert into assignments (day, person_id, source) select g::date, $1, 'confirmed' from generate_series('2027-01-01'::date, '2027-02-04', '1 day') g on conflict (day) do update set source = 'confirmed'", [pid.PD]); await h.exec('commit')
    const n = 35 - 10 // JG's 4 days and SC's 6 were there already
    assert.deepEqual(steps(await cards('JG', '2027-01'), 'January 2027 schedule'), [`MW entered it: ${n} days filled in`])
    assert.deepEqual(dayTrail(historyCards(await act('JG', 'history', { p_month: '2027-02-01' }), data), '2027-02-04').map((s) => s.text), ['MW entered January 2027, with PD on this day'])
  })
  test('settings and holidays are logged now, in the month they changed and the month of the holiday', async () => {
    await h.exec("update settings set request_deadline_day = 12 where year = 2027"); await h.exec("update holidays set name = 'Indigenous Peoples'' Day' where observed_date = '2027-10-11'")
    const everything = await cards('TC')
    assert.deepEqual(steps(everything, 'Settings for 2027'), ['A fix in the database moved the request deadline from the 15th to the 12th'])
    assert.deepEqual(steps(await cards('TC', '2027-10'), "Holiday: Indigenous Peoples' Day"), ["A fix in the database changed Indigenous Peoples' Day, Monday, Oct 11"])
  })
  test("notes are for the person and the schedulers; a swap's note is for its two people and the schedulers", async () => {
    const id = await ask('TC', 'vacation', ['2027-04-12'], 'Family trip'); await say('PD', id, true, 'Enjoy')
    await h.query("insert into assignments (day, person_id, source) values ('2027-04-20', $1, 'confirmed')", [pid.JG]); const swap = await act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-04-20'], p_note: 'Dentist' })
    await act('PC', 'take_back_vacation', { p_person: pid.TC, p_days: ['2027-04-12'], p_note: 'Short that week' })
    for (const [who, requests, swaps] of [['TC', 3, 0], ['JG', 0, 1], ['SC', 0, 1], ['PC', 3, 1], ['PD', 3, 1], ['MW', 3, 1]]) {
      const text = JSON.stringify(await act(who, 'history', { p_month: '2027-04-01' })); const has = (l) => l.filter((n) => text.includes(n)).length
      assert.deepEqual([has(['Family trip', 'Enjoy', 'Short that week']), has(['Dentist'])], [requests, swaps], who)
      const notes = await act(who, 'visible_notes'); assert.deepEqual([Object.keys(notes.requests[id] ?? {}).length, notes.swaps[swap] ? 1 : 0], [requests, swaps], `${who}: visible_notes`)
      // And not from the tables either.
      for (const sql of ['select note from requests', 'select decision_note from requests', 'select taken_back_note from requests', 'select * from requests', 'select note from swaps', 'select * from swaps']) {
        await h.exec('begin'); await h.query("select set_config('request.jwt.claim.sub', $1, true)", [uid[who]]); await h.exec('set local role authenticated')
        await refused(h.query(sql), /permission denied/); await h.exec('rollback')
      }
    }
  })
  test("accounts are for the schedulers, and nobody gets an email address or someone's email settings from it", async () => {
    await h.query("insert into auth.users (email, raw_user_meta_data) values ('rb@private', '{\"initials\":\"RB\",\"full_name\":\"Robin B\"}')")
    const [{ id }] = await all("select id from account_requests where initials = 'RB'"); await act('PC', 'decide_account', { p_id: id, p_approve: true }); await act('JG', 'update_my_notifications', { p_notify: { swaps: false } })
    assert.deepEqual(steps(await cards('PD'), 'RB asked for an account'), ['RB (Robin B) signed up', "PC approved it. They're RB on the schedule"])
    assert.equal((await cards('JG')).filter((c) => c.kind === 'account').length, 0)
    for (const who of ['JG', 'PC']) assert.doesNotMatch(JSON.stringify(await act(who, 'history')), /@|notify/)
  })
  test('an account waiting for approval can read none of it, or which months were saved; the log itself is for the schedulers', async () => {
    await today('2027-01-15'); await act('PC', 'save_month', { p_month: '2027-02-01', p_days: await fillMonth(h, '2027-02-01') })
    const { rows: [stranger] } = await h.query("insert into auth.users (email, raw_user_meta_data) values ('xx@test', '{\"initials\":\"XX\"}') returning id"); uid.XX = stranger.id
    await refused(act('XX', 'history'), /not linked/); assert.deepEqual(await act('XX', 'visible_notes'), { requests: {}, swaps: {} }); await refused(act(null, 'history'), /permission denied/)
    const count = async (who, table) => {
      await h.exec('begin'); await h.query("select set_config('request.jwt.claim.sub', $1, true)", [uid[who]]); await h.exec('set local role authenticated')
      try { return (await all(`select count(*)::int as n from ${table}`))[0].n } finally { await h.exec('rollback') }
    }
    assert.deepEqual([await count('XX', 'month_saves'), await count('JG', 'month_saves'), await count('PC', 'month_saves')], [0, 1, 1])
    assert.deepEqual([await count('XX', 'audit_log'), await count('JG', 'audit_log')], [0, 0]); assert.ok(await count('PC', 'audit_log') > 0)
  })
  test('a line written into the log by hand is there for everyone', async () => {
    await h.query("insert into audit_log (table_name, action, new_row) values ('history', 'NOTE', '{\"text\": \"Test entries from before launch were removed.\"}')")
    assert.deepEqual(steps(await cards('JG'), 'About this history'), ['Test entries from before launch were removed.'])
  })

  // ---------- My requests: what other people did that touches you (#84) ----------
  describe('My requests: the number, Current and History (#84)', () => {
    // Everything on someone's page, worked out as the site does (src/myRequests.js), with today as the checks pretend it is.
    const page = async (who) => {
      const [mine, past] = [await act(who, 'my_page'), await act(who, 'my_entries', { p_past: true })]; const { entries } = mine
      const table = (name) => all(`select to_jsonb(x) as r from ${name} x order by created_at desc`).then((l) => l.map(({ r }) => r))
      const all_ = { ...data, me: { id: pid[who] }, ...mine, requests: await table('requests'), swaps: await table('swaps') }
      const [{ now }] = await all("select today_local()::text as now")
      mock.timers.enable({ apis: ['Date'], now: new Date(`${now}T12:00:00`) })
      try { return { entries, past, number: unseenChanges(entries), data: all_, ...myLines(all_, past) } } finally { mock.timers.reset() }
    }
    const words = (s) => s.text + (s.then ? `. ${s.then}` : '') + (s.note ? ` “${s.note}”` : '')
    const brief = (l) => [dayList(l.days), l.title, ...(l.status ? [`[${l.status}${l.by ? ` ${data.peopleById[l.by].initials}` : ''}]`] : []), ...l.steps.map(words).filter(Boolean), ...l.waiting.map((w) => `(${w.text})`)].join(' | ')
    const lists = async (who) => { const p = await page(who); return { current: p.current.map(brief), history: p.history.map(brief) } }
    const number = async (who) => (await page(who)).number
    const ACK = '(Waiting for you to acknowledge it)', DECIDE = '(Waiting for a scheduler to decide)'
    const acknowledge = async (who, title) => { const l = (await page(who)).current.find((x) => x.title === title && x.news.length); await act(who, 'acknowledge_entries', { p_ids: l.news.map((n) => n.id) }); return l }
    const startAgain = () => h.exec('update entries_start set after_id = (select coalesce(max(id), 0) from audit_log)') // the line in the README
    const fix = async (...sql) => { await new Promise((r) => setTimeout(r, 3)); await h.exec(`begin; ${sql.join('; ')}; commit`) } // in the SQL editor
    const put = (days, who, source = 'confirmed') => `insert into assignments (day, person_id, source) select x, '${pid[who]}', '${source}' from unnest('{${days}}'::date[]) x`
    const have = async (days, who) => { await fix(put(days, who)); await startAgain() } // set up for a check, which isn't news
    const WEEK = ['2027-04-12', '2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16']
    const PACKAGE = 'Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29'

    // Everyone who heard about what was just done: the line it's on, and the words. Nobody else did. Then it starts again.
    // Whenever something happened, everyone's page also has to hold together, and use the History page's words.
    const heard = async ({ same = true, clicks = 1 } = {}) => {
      const got = {}
      const history = new Set((await cards('MW')).flatMap((c) => c.steps).flatMap((s) => [s.text, s.full]))
      for (const who of Object.keys(pid)) {
        const p = await page(who)
        for (const l of [...p.current, ...p.history]) assert.doesNotMatch(brief(l), /undefined|null|no longer in the app|you (has|takes|is)\b|yous?'s/, who)
        const keys = [...p.current, ...p.history].map((l) => l.key); assert.equal(new Set(keys).size, keys.length, `${who}: a line is in both`)
        for (const x of [...p.data.requests.filter((r) => r.person_id === pid[who]).map((r) => `r:${r.id}`), ...p.data.swaps.filter((s) => [s.from_person, s.to_person].includes(pid[who])).map((s) => `s:${s.id}`)]) assert.ok(keys.includes(x), `${who}: a line is in neither`)
        for (const l of [...p.current, ...p.history]) {
          const at = l.steps.map((s) => Date.parse(s.at)); assert.ok(at.length > 0 && at.every((x, i) => x > 0 && (i === 0 || x >= at[i - 1])), `${who}: every step has its time, oldest first`)
          assert.equal(new Set(l.steps.map((s) => s.id)).size, l.steps.length, `${who}: a step is there twice`)
          assert.ok(l.news.every((n) => l.steps.some((s) => s.at === n.at)), `${who}: news without its step`)
        }
        assert.deepEqual(p.current.flatMap((l) => l.news.map((n) => n.id)).sort(), p.entries.map((e) => e.id).sort(), `${who}: every entry is on one line in Current`)
        for (const s of p.entries.flatMap((e) => historyCards(e.log, data)).flatMap((c) => c.steps)) if (same && !s.told && !s.quiet) assert.ok(history.has(s.full), `History doesn't say: ${s.full}`)
        assert.equal(p.number, p.entries.length ? clicks : 0, `${who}: one click counts once`)
        const news = p.current.filter((l) => l.news.length)
        if (news.length) got[who] = news.map((l) => [l.title, l.steps.filter((s) => s.text && l.news.some((n) => n.at === s.at)).map(words).join(' / ')].filter(Boolean).join(': '))
      }
      await startAgain()
      return got
    }

    test('a request: the person who asked hears each decision, and a scheduler hears when theirs is changed', async () => {
      const jg = await ask('JG', 'call', WEEKEND), sc = await ask('SC', 'call', WEEKEND)
      assert.deepEqual(await heard(), {}, 'asking is what you do yourself, and it waits on Approvals')
      await say('PC', jg, true); assert.deepEqual(await heard(), { JG: ['Call request: PC approved it'] })
      await say('PC', sc, false); assert.deepEqual(await heard(), { SC: ['Call request: PC denied it'] })
      await act('PD', 'overrule_request', { p_id: jg, p_approve: false })
      assert.deepEqual(await heard(), { JG: ['Call request: PD overruled PC and denied it'], PC: ["PD overruled you and denied JG's call request"] })
      await act('PD', 'overrule_request', { p_id: jg, p_approve: true }); assert.deepEqual(await heard(), { JG: ['Call request: PD changed the decision and approved it'] }, 'it was already their decision')
      await act('JG', 'withdraw_request', { p_id: jg }); assert.deepEqual(await heard(), {})
      await say('PC', jg, false); assert.deepEqual(await heard(), { JG: ['Call request: PC kept it as it was'] })
      await fix(`update assignments set person_id = '${pid.TC}', request_id = null where day = '2027-04-24'`)
      assert.deepEqual(await heard(), { JG: ['Call request: A fix in the database gave Sat Apr 24 to TC'], TC: ['A fix in the database moved Sat Apr 24 from JG to you'] })
      await act('JG', 'withdraw_request', { p_id: jg }); await startAgain()
      await say('PC', jg, true); assert.deepEqual(await heard(), { JG: ['Call request: PC released it. Only Mon Apr 19, Fri Apr 23, Sun Apr 25, Thu Apr 29 came off the schedule'] }, 'as History says')
    })

    test('vacation taken back and put back: the person who is off, and the scheduler whose decision it was', async () => {
      const tc = await ask('TC', 'vacation', WEEK); await say('PC', tc, true); await startAgain()
      const click = (who, fn, ...days) => act(who, fn, { p_person: pid.TC, p_days: days })
      await click('PD', 'take_back_vacation', '2027-04-16'); assert.deepEqual(await lists('TC'), {
        current: [`Fri Apr 16 | Vacation request | [taken_back PD] | You asked | PC approved it | PD took back Fri Apr 16 | ${ACK}`], history: ['Mon Apr 12 – Thu Apr 15 | Vacation request | [approved PC] | You asked | PC approved it'] }, 'two lines now, each from the start')
      assert.deepEqual(await heard(), { TC: ['Vacation request: PD took back Fri Apr 16'], PC: ["PD took back Fri Apr 16 from TC's vacation"] })
      await click('PD', 'put_back_vacation', '2027-04-16'); assert.deepEqual(await heard(), { TC: ['Vacation request: PD put back Fri Apr 16'] }, 'PD had taken it back')
      await click('PC', 'take_back_vacation', '2027-04-12'); assert.deepEqual(await heard(), { TC: ['Vacation request: PC took back Mon Apr 12'] }, 'PC had approved it')
      await click('PD', 'put_back_vacation', '2027-04-12'); assert.deepEqual(await heard(), { TC: ['Vacation request: PD put back Mon Apr 12'], PC: ["PD put back Mon Apr 12 of TC's vacation"] }, 'PC had taken it back')
      await act('TC', 'give_back_day', { p_id: tc, p_day: '2027-04-14' }); const [{ id: part }] = await all("select id from requests where status = 'withdrawal_pending'"); assert.deepEqual(await heard(), {})
      assert.deepEqual((await lists('TC')).current, [`Wed Apr 14 | Vacation request | You asked | PC approved it | You asked to give back Wed Apr 14 | ${DECIDE}`], 'the rest stays where it was')
      await say('PD', part, true); assert.deepEqual(await heard(), { TC: ['Vacation request: PD released Wed Apr 14'] })
      // One click over days from two vacations, one PC approved and one PD did: a line each for TC, and 1 in the number.
      const other = await ask('TC', 'vacation', ['2027-04-20']); await say('PD', other, true); await startAgain()
      await click('PD', 'take_back_vacation', '2027-04-13', '2027-04-20')
      assert.deepEqual(await heard(), { TC: ['Vacation request: PD took back Tue Apr 13', 'Vacation request: PD took back Tue Apr 20'], PC: ["PD took back Tue Apr 13 from TC's vacation"] })
    })

    test("a scheduler's own request, decided by the other one, is one entry, not two", async () => {
      const pc = await ask('PC', 'vacation', ['2027-04-12', '2027-04-13']); await say('PD', pc, true); assert.deepEqual(await heard(), { PC: ['Vacation request: PD approved it'] })
      await act('PD', 'take_back_vacation', { p_person: pid.PC, p_days: ['2027-04-13'] }); assert.deepEqual(await heard(), { PC: ['Vacation request: PD took back Tue Apr 13'] })
    })

    test("a swap: whoever didn't click hears the answer or the cancelling, and a new offer isn't an entry", async () => {
      await have('2027-04-20', 'JG'); await have('2027-04-22', 'SC')
      const trade = () => act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-04-20'], p_take: ['2027-04-22'] })
      const no = await trade(); assert.deepEqual(await heard(), {}, 'it waits for an answer, which the menu counts')
      await act('SC', 'respond_swap', { p_id: no, p_accept: false }); assert.deepEqual(await heard(), { JG: ['Your trade with SC: SC declined it. SC would have taken Tue Apr 20, and you Thu Apr 22'] })
      await act('JG', 'acknowledge_swap', { p_id: no }); assert.deepEqual(await heard(), {}, 'the old Acknowledge')
      await act('JG', 'cancel_swap', { p_id: await trade() }); assert.deepEqual(await heard(), { SC: ['Your trade with JG: JG cancelled it. You would have taken Tue Apr 20, and JG Thu Apr 22'] })
      await act('SC', 'respond_swap', { p_id: await trade(), p_accept: true }); assert.deepEqual(await heard(), { JG: ['Your trade with SC: SC confirmed it. Now SC has Tue Apr 20, and you have Thu Apr 22'] })
      const asks = await act('SC', 'propose_swap', { p_to: pid.JG, p_give: [], p_take: ['2027-04-22'] }); await act('JG', 'respond_swap', { p_id: asks, p_accept: false }); assert.deepEqual(await heard(), { SC: ['You asked JG for it: JG declined it'] })
      // A swapped day stays on its old request (#26): JG gets one entry, for the answer, and nobody hears about the request.
      const id = await ask('JG', 'call', WEEKEND); await say('PC', id, true); const sat = await act('JG', 'propose_swap', { p_to: pid.TC, p_give: ['2027-04-24'] }); await startAgain()
      await act('TC', 'respond_swap', { p_id: sat, p_accept: true }); assert.deepEqual(await heard(), { JG: ['You asked TC to take it: TC confirmed it'] })
    })

    test('a saved month: both people for each day that moved, whoever approved it, and nobody for the open days', async () => {
      const jg = await ask('JG', 'call', '2027-02-26'); await say('PD', jg, true); await today('2027-01-15'); await startAgain()
      const save = async (who, days, fill) => act(who, 'save_month', { p_month: '2027-02-01', p_days: fill ? await fillMonth(h, '2027-02-01', days) : days })
      await save('PC', { '2027-02-13': pid.TC, '2027-02-27': pid.TC }, true) // SC's day from the holiday sign-up, and JG's approved one
      const M = 'when saving February'
      assert.deepEqual((await lists('SC')).current, [`Sat Feb 13 | PC gave your day to TC ${M} | ${ACK}`])
      assert.deepEqual(await heard(), {
        SC: [`PC gave your day to TC ${M}`], JG: ['Call request: PC gave Sat Feb 27 to TC when saving February 2027'],
        TC: [`PC gave you SC's Sat Feb 13 and JG's Sat Feb 27 ${M}`], PD: [`PC gave JG's day to TC ${M}`] }, 'on the request it came from, and PD had approved it')
      await save('PC', { '2027-02-13': pid.MW }); assert.deepEqual(await heard(), { TC: [`PC gave your day to MW ${M}`], MW: [`PC gave you TC's day ${M}`] }, 'an earlier saved month')
      await save('PC', { '2027-02-13': pid.TC, '2027-02-27': pid.MW }); assert.deepEqual(await heard(), { MW: [`PC gave your Sat Feb 13 to TC, and gave you TC's Sat Feb 27 ${M}`], TC: [`PC gave your Sat Feb 27 to MW, and gave you MW's Sat Feb 13 ${M}`] }, 'one each way')
      await save('PC', { '2027-02-13': pid.PC }); assert.deepEqual(await heard(), { TC: [`PC gave your day to PC ${M}`] }, 'PC did it, so PC hears nothing')
    })
    test('saving a month with nobody moved: nobody hears anything', async () => {
      const jg = await ask('JG', 'call', '2027-02-26'); await say('PD', jg, true); await today('2027-01-15'); await startAgain()
      await act('PC', 'save_month', { p_month: '2027-02-01', p_days: await fillMonth(h, '2027-02-01') }); assert.deepEqual(await heard(), {}, 'open days filled in, and days it only confirmed')
    })

    test('a fix in the SQL editor: everyone whose call, vacation, request or swap it changed', async () => {
      const off = (days, who) => `insert into unavailable_days (person_id, day, reason) select '${pid[who]}', x, 'vacation' from unnest('{${days}}'::date[]) x`
      const says = async (sql, want, why, same = true) => { await fix(...[sql].flat()); assert.deepEqual(await heard({ same }), want, why ?? sql) }
      const NEW = [undefined, false] // the History page has never listed these two: they're only news to the person
      const S = 'A fix in the database', N = 'No-call request: A fix in the database'
      await says(put('2027-04-19', 'JG'), { JG: [`${S} put you on Mon Apr 19`] })
      await says(`update assignments set person_id = '${pid.SC}' where day = '2027-04-19'`, { JG: [`${S} moved Mon Apr 19 from you to SC`], SC: [`${S} moved Mon Apr 19 from JG to you`] })
      await says("update assignments set day = '2027-04-20' where day = '2027-04-19'", { SC: [`${S} took you off Mon Apr 19. A fix in the database put you on Tue Apr 20`] }, ...NEW)
      await says("update assignments set source = 'committed' where day = '2027-04-20'", {}, 'nobody has a different day')
      await says("delete from assignments where day = '2027-04-20'", { SC: [`${S} took you off Tue Apr 20`] })
      await says(off('2027-06-07,2027-06-08', 'MW'), { MW: [`A fix in the database marked you off Mon Jun 7 – Tue Jun 8`] }, ...NEW)
      await says("delete from unavailable_days where day = '2027-06-08'", { MW: [`You are no longer off Tue Jun 8. A fix in the database`] })
      await says(`insert into requests (person_id, type, days, status, approver_role) values ('${pid.MW}', 'no_call', '{2027-06-15}', 'pending', 'call_scheduler')`, { MW: [`${N} added it`] })
      await says("update requests set days = '{2027-06-16}'", { MW: [`${N} changed its days to Wed Jun 16`] })
      await says("update requests set note = 'Dentist'", {}, 'only the note')
      await says("update requests set status = 'approved'", { MW: [`${N} approved it`] })
      await says('delete from requests', { MW: ['A fix in the database removed your no-call request'] }, 'with the request gone, it has a line of its own')
      await have('2027-04-22', 'JG'); const swap = await act('JG', 'propose_swap', { p_to: pid.TC, p_give: ['2027-04-22'] })
      await fix(`delete from swaps where id = '${swap}'`); assert.deepEqual(Object.keys(await heard()).sort(), ['JG', 'TC'], 'both people of a swap')
      await says([put('2027-04-27', 'PD'), "delete from assignments where day = '2027-04-22'"], { PD: [`${S} put you on Tue Apr 27`], JG: [`${S} took you off Thu Apr 22`] }, 'two people in one go')
      // A day of a request taken away goes on the request, though the words are about the schedule.
      const id = await ask('JG', 'call', '2027-04-28'); await say('PC', id, true); await startAgain(); await says("delete from assignments where day = '2027-04-28'", { JG: ['Call request: A fix in the database took you off Wed Apr 28'] })
    })

    test("what isn't an entry: loads, blocked weekends, settings, holidays, reminders, accounts, roles and drafts", async () => {
      // A load or a fix? The database decides who hears, and src/history.js what History calls it. They have to agree.
      const year = (from, n) => `insert into assignments (day, person_id, source) select '${from}'::date + g, '${pid.TC}', 'confirmed' from generate_series(0, ${n - 1}) g`
      for (const [sql, load] of [
        [[year('2029-01-01', 365)], true], [[year('2030-01-01', 364)], false],
        [[put('2028-07-04,2028-07-05', 'TC', 'committed')], true], [[put('2028-08-01', 'TC', 'committed'), put('2028-08-02', 'TC')], false],
        [[put('2028-09-01', 'TC', 'committed'), "delete from assignments where day = '2028-07-04'"], false],
        [["update assignments set source = 'committed' where day = '2028-08-02'"], true], // nobody's day changed, so nothing to say
      ]) {
        await fix(...sql)
        const [{ after_id }] = await all('select after_id from entries_start')
        const fixes = historyCards((await act('MW', 'history')).filter((e) => e.id > after_id), data).filter((c) => c.title === 'A change to the schedule')
        assert.equal((await act('TC', 'my_entries')).length > 0, !load, sql.join('; ')); assert.equal(fixes.length > 0, !load, sql.join('; ')); await startAgain()
      }
      const nothing = async (what) => assert.deepEqual(await heard(), {}, what)
      await fix("update settings set request_deadline_day = 12 where year = 2027", "update holidays set name = 'Fall Day' where observed_date = '2027-10-11'"); await nothing('settings and holidays')
      await fix(`insert into user_roles select '${pid.JG}', 'call_scheduler' where not exists (select 1 from user_roles where person_id = '${pid.JG}' and role = 'call_scheduler')`); await nothing('roles')
      await act('JG', 'update_my_notifications', { p_notify: { swaps: false } }); await today('2027-01-10'); await fix('select send_reminders()'); await nothing('email settings and reminders')
      await act('PC', 'save_draft', { p_month: '2027-03-01', p_days: { '2027-03-02': pid.TC } }); await nothing('a draft')
      // PC approves vacation Mon May 10 and Fri May 14, which blocks both weekends, and PD takes back the Friday, which opens one.
      const id = await ask('TC', 'vacation', ['2027-05-10', '2027-05-14']); await say('PC', id, true); await startAgain()
      await act('PD', 'take_back_vacation', { p_person: pid.TC, p_days: ['2027-05-14'] }); assert.deepEqual((await heard()).TC, ['Vacation request: PD took back Fri May 14'], 'nothing about the weekend')
      await fix("delete from unavailable_days where reason = 'blackout'"); await nothing('blocked weekends')
    })

    test('what each line in Current is waiting for: an answer, a scheduler, or you to acknowledge it', async () => {
      await have('2027-03-24,2027-05-15', 'TC'); await have('2027-04-24', 'SC')
      await act('TC', 'propose_swap', { p_to: pid.SC, p_give: ['2027-03-24'] }); await act('JG', 'propose_swap', { p_to: pid.SC, p_take: ['2027-04-24'], p_give: [] })
      await act('SC', 'propose_swap', { p_to: pid.TC, p_give: ['2027-04-24'], p_take: ['2027-05-15'] }); await ask('SC', 'vacation', ['2027-07-12', '2027-07-13'])
      assert.deepEqual((await lists('SC')).current, [
        'Wed Mar 24 | TC asks you to take it | TC asked | (Waiting for you to answer)',
        'Sat Apr 24 | JG asks you for it | JG asked | (Waiting for you to answer)',
        'Sat Apr 24, Sat May 15 | Your trade with TC | You offered it. TC takes Sat Apr 24. You take Sat May 15 | (Waiting for TC to answer)',
        `Mon Jul 12 – Tue Jul 13 | Vacation request | You asked | ${DECIDE}`])
      assert.deepEqual((await lists('TC')).current, [
        'Wed Mar 24 | You asked SC to take it | You asked | (Waiting for SC to answer)',
        'Sat Apr 24, Sat May 15 | SC offers you a trade | SC offered it. You take Sat Apr 24. SC takes Sat May 15 | (Waiting for you to answer)'])
      // JG asks to withdraw a call before acknowledging its approval: both, and it leaves when neither is left.
      const id = await ask('JG', 'call', '2027-06-08'); await say('PC', id, true); await act('JG', 'withdraw_request', { p_id: id })
      const june = async () => { const l = await lists('JG'); return [l.current.find((x) => /Jun 8/.test(x)), l.history.find((x) => /Jun 8/.test(x))] }
      assert.deepEqual(await june(), [`Tue Jun 8 | Call request | You asked | PC approved it | You asked to withdraw it | ${DECIDE} | ${ACK}`, undefined])
      await acknowledge('JG', 'Call request'); assert.deepEqual(await june(), [`Tue Jun 8 | Call request | You asked | PC approved it | You asked to withdraw it | You acknowledged it | ${DECIDE}`, undefined])
      await say('PC', id, true); assert.deepEqual(await june(), [`Tue Jun 8 | Call request | [withdrawn] | You asked | PC approved it | You asked to withdraw it | You acknowledged it | PC released it | ${ACK}`, undefined])
      await acknowledge('JG', 'Call request'); assert.deepEqual(await june(), [undefined, 'Tue Jun 8 | Call request | [withdrawn] | You asked | PC approved it | You asked to withdraw it | You acknowledged it | PC released it | You acknowledged it'])
      for (const who of ['JG', 'SC', 'TC']) for (const l of (await page(who)).current) assert.ok(l.waiting.length > 0 && l.waiting.every((w) => /^Waiting for /.test(w.text)), who)
      await heard({ clicks: 0 })
    })

    test('Current or History: settled when it is acknowledged, answered, cancelled or deleted, and a line comes back when something changes', async () => {
      const so = 'You asked | PC denied it | You acknowledged it', then = `${so} | PD overruled PC and approved it` // the trail so far
      const where = async (who) => { const l = await lists(who); return [l.current.length, l.history.length] }
      const id = await ask('SC', 'call', WEEKEND); assert.deepEqual(await where('SC'), [1, 0]); await say('PC', id, false)
      await act('SC', 'mark_entries_seen', { p_ids: (await page('SC')).entries.map((e) => e.id) }); assert.deepEqual([await where('SC'), await number('SC')], [[1, 0], 0], "seeing it isn't enough")
      await acknowledge('SC', 'Call request'); assert.deepEqual((await lists('SC')), { current: [], history: [`${PACKAGE} | Call request | [denied PC] | ${so}`] })
      await act('PD', 'overrule_request', { p_id: id, p_approve: true }); assert.deepEqual([await lists('SC'), await number('SC')], [{ current: [`${PACKAGE} | Call request | [approved PD] | ${then} | ${ACK}`], history: [] }, 1], 'back again')
      await acknowledge('SC', 'Call request'); assert.deepEqual((await lists('SC')).history, [`${PACKAGE} | Call request | [approved PD] | ${then} | You acknowledged it`], 'settled, though the days are still ahead')
      await act('SC', 'withdraw_request', { p_id: id }); assert.deepEqual((await lists('SC')).current, [`${PACKAGE} | Call request | ${then} | You acknowledged it | You asked to withdraw it | ${DECIDE}`]); await say('PC', id, false); await acknowledge('SC', 'Call request')
      const gone = await ask('SC', 'no_call', '2027-03-09'); await act('SC', 'withdraw_request', { p_id: gone }); assert.deepEqual((await lists('SC')).history.at(-1), 'Tue Mar 9 | No-call request | [withdrawn] | You asked | You took the request back')
      // A swap: settled for SC on answering, and for JG on Acknowledge. Cancelled: at once for JG, on Acknowledge for SC.
      await have('2027-03-16', 'JG'); const offer = () => act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-03-16'] })
      await act('SC', 'respond_swap', { p_id: await offer(), p_accept: false }); const no = 'Tue Mar 16 | You asked SC to take it | [declined] | You asked | SC declined it'
      assert.ok((await lists('SC')).history.includes('Tue Mar 16 | JG asked you to take it | [declined] | JG asked | You declined it')); assert.deepEqual(await lists('JG'), { current: [`${no} | ${ACK}`], history: [] })
      await acknowledge('JG', 'You asked SC to take it'); assert.deepEqual(await lists('JG'), { current: [], history: [`${no} | You acknowledged it`] })
      assert.ok((await lists('SC')).history.includes('Tue Mar 16 | JG asked you to take it | [declined] | JG asked | You declined it | JG acknowledged it'), 'both people see it'); assert.equal(await number('SC'), 0, "and it isn't news")
      await act('JG', 'cancel_swap', { p_id: await offer() }); assert.equal((await lists('JG')).history.at(-1), 'Tue Mar 16 | You asked SC to take it | [cancelled] | You asked | You cancelled it'); assert.equal((await lists('SC')).current.length, 1)
      await have('2027-03-17', 'JG'); await have('2027-03-18', 'SC'); await act('SC', 'respond_swap', { p_id: await act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-03-17'], p_take: ['2027-03-18'] }), p_accept: true })
      assert.ok((await lists('SC')).history.includes('Wed Mar 17 – Thu Mar 18 | Your trade with JG | [confirmed] | JG offered it | You confirmed it. Now you have Wed Mar 17, and JG has Thu Mar 18'), 'a trade says who has which day')
      // A change with no request behind it, for the two people it touched.
      await fix(`update assignments set person_id = '${pid.TC}' where day = '2027-03-16'`); const words = 'Tue Mar 16 | A fix in the database moved Tue Mar 16 from JG to you'
      assert.deepEqual(await lists('TC'), { current: [`${words} | ${ACK}`], history: [] }); await acknowledge('TC', words.slice(13)); assert.deepEqual(await lists('TC'), { current: [], history: [`${words} | You acknowledged it`] })
    })

    test('the whole trail: every step of a request and a swap with its time, for everyone it belongs to and nobody else', async () => {
      const trail = async (who, of) => { const p = await page(who); return [...p.current, ...p.history].find((l) => l.key === of)?.steps.map(words) }
      const jg = await ask('JG', 'call', WEEKEND, 'Family in town'); await say('PC', jg, true, 'Enjoy'); await acknowledge('JG', 'Call request')
      const s = await act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-04-24'], p_note: 'Dentist' }); await act('SC', 'respond_swap', { p_id: s, p_accept: true })
      const swap = ['You asked “Dentist”', 'SC confirmed it']; assert.deepEqual(await trail('JG', `s:${s}`), swap)
      const [{ n }] = await all('select count(*)::int as n from audit_log'); await acknowledge('JG', 'You asked SC to take it')
      assert.deepEqual(await trail('JG', `s:${s}`), [...swap, 'You acknowledged it']); assert.deepEqual(await trail('SC', `s:${s}`), ['JG asked “Dentist”', 'You confirmed it', 'JG acknowledged it'], 'both people see it')
      assert.deepEqual([await number('SC'), (await page('SC')).current.length, await all('select count(*)::int as n from audit_log')], [0, 0, [{ n }]], "not news to SC, and not in the log")
      assert.deepEqual(await trail('JG', `r:${jg}`), ['You asked “Family in town”', 'PC approved it “Enjoy”', 'You acknowledged it', 'SC confirmed your swap. Now SC has Sat Apr 24'], 'the request says where its day went')
      for (const who of ['MW', 'PC', 'TC']) { const p = await act(who, 'my_page'); assert.deepEqual([p.log, p.acknowledged], [[], []], who) }
      assert.doesNotMatch(JSON.stringify(await act('SC', 'my_page')), /Family in town|Enjoy/, "SC is in the swap, not the request")
      // The steps are the ones on the History page, at the same times.
      const history = (await cards('MW')).find((c) => c.key === jg).steps.map((x) => x.at); assert.ok((await page('JG')).history.find((l) => l.key === `r:${jg}`).steps.every((x) => x.text === 'You acknowledged it' || history.includes(x.at)))
      // The Acknowledge from before this (#75) kept its time on the swap.
      await have('2027-04-20', 'JG'); const old = await act('JG', 'propose_swap', { p_to: pid.TC, p_give: ['2027-04-20'] }); await act('TC', 'respond_swap', { p_id: old, p_accept: false }); await act('JG', 'acknowledge_swap', { p_id: old }); await startAgain()
      assert.deepEqual([await trail('JG', `s:${old}`), await trail('TC', `s:${old}`)], [['You asked', 'TC declined it', 'You acknowledged it'], ['JG asked', 'You declined it', 'JG acknowledged it']])
    })

    test('days that became a request of their own keep the trail from before, and not what happened to the rest', async () => {
      const id = await ask('TC', 'vacation', WEEK); await say('PC', id, true); await acknowledge('TC', 'Vacation request')
      await act('PD', 'take_back_vacation', { p_person: pid.TC, p_days: ['2027-04-16'] }); await acknowledge('TC', 'Vacation request')
      const start = 'Vacation request | [approved PC] | You asked | PC approved it | You acknowledged it', taken = 'You asked | PC approved it | You acknowledged it | PD took back Fri Apr 16 | You acknowledged it'
      assert.deepEqual((await lists('TC')).history, [`Fri Apr 16 | Vacation request | [taken_back PD] | ${taken}`, `Mon Apr 12 – Thu Apr 15 | ${start}`])
      await act('TC', 'give_back_day', { p_id: id, p_day: '2027-04-13' }); const { current, history } = await lists('TC')
      assert.deepEqual(current, [`Tue Apr 13 | Vacation request | You asked | PC approved it | You acknowledged it | You asked to give back Tue Apr 13 | ${DECIDE}`], "not Friday's")
      assert.equal(history[1], `Mon Apr 12, Wed Apr 14 – Thu Apr 15 | ${start}`); await heard()
    })

    test('the day after its last day everything is settled, and what ran out of time says so; not the day itself', async () => {
      await have('2027-04-20', 'JG'); await act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-04-20'] }); const id = await ask('SC', 'call', '2027-04-21'); await ask('MW', 'no_call', '2027-04-22')
      await say('PC', id, true); await fix(put('2027-04-19,2027-04-22', 'TC')); const kept = await ask('PD', 'no_call', '2027-04-26'); await say('PC', kept, true); await startAgain(); await act('PD', 'withdraw_request', { p_id: kept })
      const id2 = await ask('SC', 'no_call', '2027-04-22'); await say('PC', id2, false); await fix("delete from assignments where day in ('2027-04-19', '2027-04-22')")
      const state = async (who) => { const l = await lists(who); return [l.current.length, l.history.length, await number(who)] }
      for (const [d, want] of [['2027-04-19', { JG: [1, 0, 0], SC: [2, 1, 1], MW: [1, 0, 0], TC: [1, 0, 1] }], ['2027-04-20', { JG: [1, 0, 0], SC: [2, 1, 1] }], ['2027-04-21', { JG: [0, 1, 0], SC: [1, 2, 1] }], ['2027-04-22', { SC: [1, 2, 1], MW: [1, 0, 0], TC: [1, 0, 1] }], ['2027-04-23', { SC: [0, 3, 0], MW: [0, 1, 0], TC: [0, 1, 0] }]]) {
        await today(d); for (const [who, w] of Object.entries(want)) assert.deepEqual(await state(who), w, `${who} on ${d}`)
      }
      assert.deepEqual((await lists('JG')).history, ['Tue Apr 20 | You asked SC to take it | [unanswered] | You asked']); assert.ok((await lists('SC')).history.includes('Tue Apr 20 | JG asked you to take it | [unanswered] | JG asked'))
      assert.deepEqual((await lists('MW')).history, ['Thu Apr 22 | No-call request | [undecided] | You asked']); assert.match((await lists('TC')).history[0], /^Mon Apr 19, Thu Apr 22 \| .*took you off Mon Apr 19, Thu Apr 22$/, 'never acknowledged')
      await today('2027-04-27'); assert.deepEqual((await lists('PD')).history, ['Mon Apr 26 | No-call request | [undecided] | You asked | PC approved it | You asked to withdraw it'], 'nobody decided this one either')
      // What's past is past: a fix to a day that has gone by is no news, and only on record.
      await startAgain(); await fix(put('2027-04-05', 'PC')); assert.deepEqual(await state('PC'), [0, 1, 0])
    })

    test('both lists go by date, by a line\'s first day, and then by who asked first', async () => {
      await ask('JG', 'no_call', '2027-02-17'); await ask('JG', 'no_call', '2027-02-10'); await ask('JG', 'call', WEEKEND); await have('2027-04-19', 'JG'); await act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-04-19'] }); await ask('JG', 'vacation', ['2027-04-20', '2027-06-01'])
      const days = (l) => l.map((x) => x.split(' | ').slice(0, 2).join(' | '))
      const byDate = ['Wed Feb 10 | No-call request', 'Wed Feb 17 | No-call request', `${PACKAGE} | Call request`, 'Mon Apr 19 | You asked SC to take it', 'Tue Apr 20, Tue Jun 1 | Vacation request']
      assert.deepEqual(days((await lists('JG')).current), byDate)
      await today('2027-06-02'); const [a, b, c, d, e] = byDate; assert.deepEqual(days((await lists('JG')).history), [e, c, d, b, a], 'latest first, and still who asked first on Apr 19')
    })

    test('one Acknowledge covers all the news on its line, and not what came after the page loaded', async () => {
      const mw = await ask('MW', 'no_call', '2027-03-09'); await say('PC', mw, true); await act('PD', 'overrule_request', { p_id: mw, p_approve: false })
      assert.deepEqual([(await lists('MW')).current, await number('MW')], [[`Tue Mar 9 | No-call request | [denied PD] | You asked | PC approved it | PD overruled PC and denied it | ${ACK}`], 2], 'one line, both steps, and two clicks')
      const loaded = (await page('MW')).current[0].news.map((n) => n.id); await act('PD', 'overrule_request', { p_id: mw, p_approve: true }) // 30 seconds after the page loaded
      await act('MW', 'acknowledge_entries', { p_ids: loaded }); assert.deepEqual([(await lists('MW')).current, await number('MW')], [[`Tue Mar 9 | No-call request | [approved PD] | You asked | PC approved it | PD overruled PC and denied it | PD changed the decision and approved it | You acknowledged it | ${ACK}`], 1])
      await act('MW', 'acknowledge_entries', { p_ids: loaded }) // the other device had them on the screen still
      const [last] = (await page('MW')).entries; await refused(act('SC', 'acknowledge_entries', { p_ids: [last.id] }), /isn't open any more/); assert.equal(await number('MW'), 1)
      await acknowledge('MW', 'No-call request'); assert.equal((await lists('MW')).current.length, 0); assert.deepEqual((await lists('PC')).current.length, 1, "PC's own is still there")
      await today('2027-03-10'); const pc = (await all(`select min(id)::int as id from audit_log where table_name = 'requests'`))[0].id; await refused(act('PC', 'acknowledge_entries', { p_ids: [pc] }), /isn't open any more/)
    })

    test("only the entries the page showed are marked: one that came after it loaded stays unseen, and someone else's are left alone", async () => {
      const [a, b] = [await ask('SC', 'call', WEEKEND), await ask('SC', 'no_call', '2027-03-09')]; await say('PC', a, false)
      const shown = (await page('SC')).entries.map((e) => e.id); await say('PC', b, false)
      const mark = (who, ids) => act(who, 'mark_entries_seen', { p_ids: ids })
      await mark('JG', shown); assert.equal(await number('SC'), 2); await mark('SC', shown); await mark('SC', shown) // two devices
      const now = await page('SC'); assert.deepEqual([now.number, now.entries.map((e) => e.seen), now.current.length], [1, [false, true], 2], 'seen ones stay in Current')
      await mark('SC', [1, 999999]); await mark('SC', []); assert.deepEqual((await all('select count(*)::int as n from entries_seen')), [{ n: 1 }])
    })

    test('everyone starts at zero: when the file is applied, when someone joins, and when it is set again at launch', async () => {
      for (const who of Object.keys(pid)) assert.equal(await number(who), 0, who)
      // Applied over a log with things in it, as it will be on the live project.
      const jg = await ask('JG', 'call', WEEKEND); await say('PC', jg, true); assert.equal(await number('JG'), 1)
      await h.exec('drop table entries_seen, entries_start; drop function my_page, my_entries, mark_entries_seen, acknowledge_entries')
      await h.exec(readFileSync(new URL('../supabase/migrations/20261225000001_my_requests_number.sql', import.meta.url), 'utf8'))
      assert.deepEqual([await number('JG'), await lists('JG')], [0, { current: [], history: [`${PACKAGE} | Call request | [approved PC] | You asked | PC approved it`] }], 'what was decided before is settled, with its steps')
      await say('PC', await ask('JG', 'no_call', '2027-03-09'), false); assert.equal(await number('JG'), 1); await startAgain(); assert.equal(await number('JG'), 0)
      // Someone new: zero, then their first change counts, even if they've never opened the page.
      const { rows: [rb] } = await h.query("insert into auth.users (email, raw_user_meta_data) values ('rb@test', '{\"initials\":\"RB\",\"full_name\":\"Robin B\"}') returning id"); uid.RB = rb.id
      await act('PC', 'decide_account', { p_id: (await all("select id from account_requests where initials = 'RB'"))[0].id, p_approve: true })
      pid.RB = (await all("select id from people where initials = 'RB'"))[0].id; data.peopleById[pid.RB] = { id: pid.RB, initials: 'RB' }
      assert.deepEqual([await number('RB'), await lists('RB')], [0, { current: [], history: [] }]); await say('PC', await ask('RB', 'call', '2027-04-20'), true); assert.equal(await number('RB'), 1)
    })

    test('nobody can read the tables, looking adds nothing to the log, and no note, email address or waiting account gets in', async () => {
      const id = await ask('TC', 'vacation', ['2027-04-12', '2027-04-13'], 'Family trip'); await say('PD', id, true, 'Enjoy'); await act('PC', 'take_back_vacation', { p_person: pid.TC, p_days: ['2027-04-12'], p_note: 'Short that week' })
      await have('2027-04-20', 'JG'); const swap = await act('JG', 'propose_swap', { p_to: pid.SC, p_give: ['2027-04-20'], p_note: 'Dentist' }); await act('SC', 'respond_swap', { p_id: swap, p_accept: false })
      await h.exec('update entries_start set after_id = 0'); const [{ n }] = await all('select count(*)::int as n from audit_log')
      for (const who of Object.keys(pid)) for (const p_past of [false, true]) {
        const got = JSON.stringify(await act(who, 'my_entries', { p_past })); assert.doesNotMatch(got, /@|notify|Family trip|Enjoy|Short that week|Dentist|_note|"note"/, who)
        await act(who, 'mark_entries_seen', { p_ids: JSON.parse(got).map((e) => e.id) })
      }
      const [first] = await act('TC', 'my_entries'); await act('TC', 'acknowledge_entries', { p_ids: [first.id] }); assert.deepEqual(await all('select count(*)::int as n from audit_log'), [{ n }])
      for (const table of ['entries_seen', 'entries_start']) {
        assert.deepEqual(await all('select tgname from pg_trigger where tgrelid = $1::regclass and not tgisinternal', [table]), [], 'no log trigger, ever')
        for (const role of ['anon', 'authenticated', 'service_role']) for (const sql of [`select * from ${table}`, `delete from ${table}`]) {
          await h.exec('begin'); await h.query("select set_config('request.jwt.claim.sub', $1, true)", [uid.MW]); await h.exec(`set local role ${role}`)
          await refused(h.query(sql), /permission denied/); await h.exec('rollback')
        }
      }
      const { rows: [xx] } = await h.query("insert into auth.users (email, raw_user_meta_data) values ('xx@test', '{\"initials\":\"XX\"}') returning id"); uid.XX = xx.id
      for (const [fn, args] of [['my_page'], ['my_entries'], ['mark_entries_seen', { p_ids: [first.id] }], ['acknowledge_entries', { p_ids: [first.id] }]]) {
        await refused(act('XX', fn, args), /not linked/); await refused(act(null, fn, args), /permission denied/)
      }
    })
  })
})
