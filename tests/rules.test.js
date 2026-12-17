// The scheduling rules, checked in the database, which is where they're enforced.
// Run with: npm run test:rules
// Each check starts from the 2027 starting schedule and undoes everything it did.
import { after, before, beforeEach, afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { openDatabase, callAs } from './support/database.js'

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
const enter = (who, days) => as(who, 'import_confirmed', { p_rows: Object.entries(days).map(([day, initials]) => ({ day, initials })) })
const offer = (from, to, give, take = []) => as(from, 'propose_swap', { p_to: person[to], p_give: give, p_take: take })
const confirm = (who, id, giveUp) => as(who, 'respond_swap', { p_id: id, p_accept: true, ...(giveUp && { p_give_up: giveUp }) })
const swap = async (from, to, days) => confirm(to, await offer(from, to, days))
const itIs = (day) => db.query("select set_config('test.today', $1, true)", [day])

// ---------- What the schedule says ----------
const rows = async (sql, args) => (await db.query(sql, args)).rows
const onCall = async (day) => (await rows('select initials from assignments a join people p on p.id = person_id where day = $1', [day]))[0]?.initials ?? null
const daysOff = async (who, reason) => (await rows('select day::text from unavailable_days where person_id = $1 and reason = $2 order by day', [person[who], reason])).map((r) => r.day)
const decider = async (id) => (await rows('select approver_role from requests where id = $1', [id]))[0].approver_role
const counts = async (who) => (await rows("select weekdays::int, weekend_blocks::float as weekends, holidays::int, total::int from counts where initials = $1 and year = 2027 and scope = 'anticipated'", [who]))[0]
const nobodyOnCallWhileOff = async () => assert.equal((await rows('select 1 from assignments join unavailable_days using (day, person_id)')).length, 0)
const pkg = async (day, kind = 'call') => (await rows('select array(select unnest(package_days($1, $2))::text) as days', [day, kind]))[0].days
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
    const holidays = (await rows("select observed_date::text as d from holidays where rule = 'monday' order by 1")).map((h) => h.d)
    assert.equal(holidays.length, 6)
    for (const h of holidays) {
      const [{ call, block }] = await rows('select array(select ($1::date + x)::text from unnest(array[-7, -3, -2, -1, 0, 3]) x) as call, array(select ($1::date + x)::text from unnest(array[-3, -2, -1, 0]) x) as block', [h])
      assert.deepEqual(await pkg(h), call); assert.deepEqual(await pkg(h, 'no_call'), block)
    }
  })
  test('someone who already has the Monday before a holiday weekend keeps it, and the other five days are approved (#45)', async () => {
    await db.exec("delete from assignments where day between '2027-08-30' and '2027-09-09'"); await enter('PC', { '2027-08-30': 'SC' })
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
          await db.exec('delete from assignments') // holiday sign-ups, so nobody holds a Monday
          await itIs(closes); assert.deepEqual(await covers(await request('JG', type, day)), whole)
          await db.exec('rollback to savepoint weekend')
          await itIs(next); await refused(request('JG', type, day), /closed on/)
        }
      }
    }
  })
  test('a Monday or Thursday by itself keeps its own month\'s deadline', async () => {
    await itIs('2027-03-15'); await refused(request('JG', 'call', MONDAY), /March 2027 closed on Feb 15/)
    await itIs('2027-04-15'); assert.deepEqual(await covers(await request('JG', 'call', '2027-05-06')), ['2027-05-06'])
    await itIs('2027-04-16'); await refused(request('SC', 'call', '2027-05-06'), /May 2027 closed on Apr 15/)
  })
  test("a request can't be for part of a weekend, even sent around the website", async () => {
    await refused(request('JG', 'call', '2027-04-24', '2027-04-25'), /one day or one weekend at a time/)
    await refused(request('JG', 'no_call', '2027-04-22', '2027-04-23'), /one day or one weekend at a time/)
    assert.deepEqual(await covers(await request('JG', 'no_call', '2027-04-24', '2027-04-24')), ['2027-04-23', '2027-04-24', '2027-04-25'])
  })
  test('a Monday before that someone holds stays with them, and the rest is approved', async () => {
    await enter('PC', { [MONDAY]: 'SC' }); await itIs('2027-03-10')
    const id = await request('JG', 'call', '2027-04-03'); assert.deepEqual(await covers(id), OTHER_DAYS)
    await approve('PC', id); assert.equal(await onCall(MONDAY), 'SC')
    for (const d of OTHER_DAYS) assert.equal(await onCall(d), 'JG')
  })
  test('the same when the Monday is taken while the request waits, and on weekends inside one month', async () => {
    const weekend = await request('JG', 'call', '2027-04-23')
    await approve('PC', await request('SC', 'call', '2027-04-19'))
    assert.equal((await covers(weekend)).length, 5)
    await approve('PC', weekend); assert.equal(await onCall('2027-04-19'), 'SC')
    assert.deepEqual(await covers(weekend), ['2027-04-23', '2027-04-24', '2027-04-25', '2027-04-29'])
  })
  test('a day off only matters on the days they would get', async () => {
    await approve('PC', await request('JG', 'no_call', MONDAY)); await enter('PC', { [MONDAY]: 'SC' })
    await approve('PC', await request('JG', 'call', '2027-04-02')); assert.equal(await onCall('2027-04-02'), 'JG')
  })
  test('only the Monday works that way: a taken Thursday or weekend day still blocks approval', async () => {
    await enter('PC', { '2027-04-08': 'SC' }); await refused(approve('PC', await request('JG', 'call', '2027-04-02')), /Thu Apr 8 is already held by SC/)
    const weekend = await request('TC', 'call', '2027-04-23')
    for (const [d, name] of [['2027-04-23', 'Fri Apr 23'], ['2027-04-24', 'Sat Apr 24'], ['2027-04-25', 'Sun Apr 25']]) {
      await db.exec('savepoint taken')
      await db.query("insert into assignments (day, person_id, source) values ($1, $2, 'confirmed')", [d, person.SC])
      await refused(approve('PC', weekend), new RegExp(`${name} is already held by SC`))
      await db.exec('rollback to savepoint taken')
    }
  })
  test('a waiting request for an early-April weekend holds up its Monday in March', async () => {
    const id = await request('JG', 'call', '2027-04-02')
    await refused(enter('PC', { [MONDAY]: 'SC' }), /JG: call Mon Mar 29, Fri Apr 2 – Sun Apr 4, Thu Apr 8 \(PC decides\)/)
    await approve('PC', id); await enter('PC', { [MONDAY]: 'JG' })
  })
  test("withdrawing follows the Friday's deadline too", async () => {
    const id = await request('JG', 'call', '2027-04-02'); await approve('PC', id)
    await itIs('2027-03-16'); await refused(withdraw('JG', id), /deadline for this call was Mar 15\. Arrange a swap/)
    await itIs('2027-03-15'); await withdraw('JG', id); await approve('PC', id)
    for (const d of APR_2) assert.equal(await onCall(d), null)
  })
  test('withdrawing leaves the days already on a finished schedule with that person', async () => {
    const id = await request('JG', 'call', '2027-04-02'); await approve('PC', id)
    await enter('PC', { [MONDAY]: 'JG' }); await itIs('2027-03-01'); await withdraw('JG', id); await approve('PC', id)
    assert.equal(await onCall(MONDAY), 'JG'); for (const d of OTHER_DAYS) assert.equal(await onCall(d), null)
    await swap('JG', 'SC', [MONDAY]); assert.equal(await onCall(MONDAY), 'SC')
  })
  test("the same for a Monday they already had, and there's nothing to withdraw once every day is finished", async () => {
    await enter('PC', { [MONDAY]: 'JG' })
    const id = await request('JG', 'call', '2027-04-02'); assert.deepEqual(await covers(id), APR_2); await approve('PC', id)
    await withdraw('JG', id); await deny('PC', id)
    await enter('PC', Object.fromEntries(OTHER_DAYS.map((d) => [d, 'JG'])))
    await refused(withdraw('JG', id), /already on the finished schedule\. Arrange a swap/)
  })
})

describe('Who decides', () => {
  test("call goes to PC and vacation to PD; a scheduler's own request goes to the other one", async () => {
    assert.equal(await decider(await request('JG', 'call', '2027-04-20')), 'call_scheduler')
    assert.equal(await decider(await request('JG', 'vacation', '2027-05-04')), 'vacation_scheduler')
    assert.equal(await decider(await request('PC', 'call', '2027-04-20')), 'vacation_scheduler')
    assert.equal(await decider(await request('PD', 'vacation', '2027-05-04')), 'call_scheduler')
  })
  test('call takers decide nothing, PC and PD not their own, and PC not vacation', async () => {
    const jg = await request('JG', 'call', '2027-04-20')
    for (const who of ['SC', 'JG']) await refused(approve(who, jg), /can't decide/)
    await refused(approve('PC', await request('PC', 'call', '2027-04-21')), /can't decide/)
    await refused(approve('PC', await request('JG', 'vacation', '2027-05-04')), /can't decide/)
  })
  test('PD can decide a waiting call request', async () => assert.equal(await approve('PD', await request('JG', 'call', '2027-04-20')), 'approved'))
  test('only PC or an admin can enter the schedule', async () => {
    for (const who of ['JG', 'PD']) await refused(enter(who, { '2027-04-20': 'SC' }), /Only the call scheduler or an admin/)
    await enter('PC', { '2027-04-20': 'SC' }); await enter('MW', { '2027-04-21': 'SC' })
  })
  test("a day that's already someone's can't be approved for another person", async () => {
    await enter('PC', { '2027-04-20': 'SC' })
    await refused(approve('PC', await request('JG', 'call', '2027-04-20')), /Tue Apr 20 is already held by SC/)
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
  test("MW's call and no call go to PC and vacation to PD; PD can decide them all, and PC not the vacation", async () => {
    const [call, noCall, vacation] = [await request('MW', 'call', '2027-04-20'), await request('MW', 'no_call', '2027-04-21'), await request('MW', 'vacation', '2027-08-03')]
    assert.deepEqual([await decider(call), await decider(noCall), await decider(vacation)], ['call_scheduler', 'call_scheduler', 'vacation_scheduler'])
    await refused(approve('PC', vacation), /can't decide/)
    await approve('PC', call); await approve('PD', noCall); await approve('PD', vacation)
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
      await refused(overrule(who, yes, 'denied'), /your own request|Only PD or an admin/); await refused(overrule(who, no, 'approved'), /your own request|Only PD or an admin/)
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
      await refused(overrule('MW', id, yes ? 'denied' : 'approved'), /PD's decisions are final/)
      await overrule('PD', id, yes ? 'denied' : 'approved') // PD can change PD's own mind
    }
    const mw = await decided('SC', 'call', '2027-04-22', true, 'MW')
    await overrule('MW', mw, 'denied'); await overrule('PD', mw, 'approved'); await refused(overrule('MW', mw, 'denied'), /final/)
  })
  test("PC and call takers can't overrule, not even PC's own decision", async () => {
    const [yes, no] = [await decided('JG', 'call', '2027-04-20'), await decided('JG', 'call', '2027-04-21', false)]
    for (const who of ['PC', 'SC', 'JG']) { await refused(overrule(who, yes, 'denied'), /Only PD or an admin/); await refused(overrule(who, no, 'approved'), /Only PD or an admin/) }
  })
  test("nobody can reverse someone else's approved vacation, even once its owner asks to withdraw it", async () => {
    const id = await decided('JG', 'vacation', '2027-04-12', true, 'MW', '2027-04-16')
    for (const who of ['PD', 'MW']) await refused(overrule(who, id, 'denied'), /Only JG can give up an approved vacation/)
    await withdraw('JG', id); for (const who of ['PD', 'MW']) await refused(overrule(who, id, 'denied'), /Only JG can give up/)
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
    await swap('JG', 'SC', ['2027-04-24']); await enter('PC', { '2027-04-19': 'JG' })
    await overrule('PD', id, 'denied')
    assert.deepEqual(await Promise.all(WEEKEND.map(onCall)), ['JG', null, 'SC', null, null])
  })
  test('with nothing left to open up, the approval stands and it says why', async () => {
    const id = await decided('JG', 'call', '2027-04-20'); await enter('PC', { '2027-04-20': 'JG' })
    await refused(overrule('PD', id, 'denied'), /no days left to open up/); assert.equal(await status(id), 'approved')
  })
  test('undoing a request leaves the days they already had, whether overruled or withdrawn', async () => {
    const monday = await decided('SC', 'call', '2027-04-19'); await swap('SC', 'JG', ['2027-04-19'])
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
    const off = await decided('SC', 'no_call', '2027-04-21', false); await enter('PC', { '2027-04-21': 'SC', '2027-04-28': 'SC' })
    await refused(overrule('PD', off, 'approved'), /SC is on call Wed Apr 21\. They have to swap/)
    await refused(overrule('PD', await decided('TC', 'call', '2027-04-28', false), 'approved'), /Wed Apr 28 is already held by SC/)
    const weekend = await decided('JG', 'call', '2027-04-24', false); await enter('PC', { '2027-04-19': 'SC' })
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
    const id = await decided('JG', 'call', '2027-04-20'); await overrule('PD', id, 'denied'); await enter('PC', { '2027-04-20': 'SC' })
  })
  test('the log shows who changed what, and when', async () => {
    const id = await decided('JG', 'call', '2027-04-20'); await overrule('PD', id, 'denied'); await overrule('PD', id, 'approved')
    assert.deepEqual(await rows("select actor, old_row->>'status' as was, new_row->>'status' as now, at is not null as dated from audit_log where table_name = 'requests' and action = 'UPDATE' and row_key = $1 order by id", [id]),
      [[user.PC, 'pending', 'approved'], [user.PD, 'approved', 'denied'], [user.PD, 'denied', 'approved']].map(([actor, was, now]) => ({ actor, was, now, dated: true })))
    assert.deepEqual(await rows("select actor, old_row->>'day' as day from audit_log where table_name = 'assignments' and action = 'DELETE'"), [{ actor: user.PD, day: '2027-04-20' }])
  })
})

describe('Weekends blocked by vacation', () => {
  const blockedBy = async (start, end) => { await approve('PD', await request('JG', 'vacation', start, end)); return daysOff('JG', 'blackout') }
  test('a full week blocks the Fri–Sun before and the Sat–Sun after', async () =>
    assert.deepEqual(await blockedBy('2027-04-12', '2027-04-16'), ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-17', '2027-04-18']))
  test('two weeks in a row cover three weekends', async () =>
    assert.deepEqual(await blockedBy('2027-04-12', '2027-04-23'), ['2027-04-09', '2027-04-10', '2027-04-11', '2027-04-24', '2027-04-25']))
  test('a partial week blocks nothing', async () => assert.deepEqual(await blockedBy('2027-04-12', '2027-04-15'), []))
})

describe('No call on a day off (#22)', () => {
  const vacation = async (who = 'JG') => { const id = await request(who, 'vacation', '2027-04-12', '2027-04-16'); await approve('PD', id); return id }

  test('entering the schedule refuses vacation, a blocked weekend and no call, names each day, and saves nothing', async () => {
    await vacation(); await approve('PC', await request('JG', 'no_call', '2027-04-24'))
    await refused(enter('PC', { '2027-04-13': 'SC', '2027-04-14': 'JG', '2027-04-17': 'JG', '2027-04-24': 'JG' }),
      /Nothing was saved[\s\S]*JG is on vacation Wed Apr 14; off for the weekend around a vacation Sat Apr 17; approved for no call Sat Apr 24/)
    assert.equal(await onCall('2027-04-13'), null)
    await enter('PC', { '2027-04-14': 'SC', '2027-04-17': 'SC' })
  })
  test('nobody can force it: not MW, and not by approving a call request', async () => {
    const call = await request('JG', 'call', '2027-04-14'); await vacation()
    await refused(approve('MW', call), /JG is on vacation Wed Apr 14/); await deny('PC', call)
    await refused(enter('MW', { '2027-04-14': 'JG' }), /JG is on vacation/)
  })
  test('swap first, then ask: no vacation or no call while you are on call in it, or in a weekend it would block', async () => {
    await enter('PC', { '2027-04-14': 'JG', '2027-04-10': 'JG' })
    await refused(vacation(), /You're on call Wed Apr 14\. Swap that call with someone first/)
    await offer('JG', 'SC', ['2027-04-14']); await refused(vacation(), /You're on call Wed Apr 14/) // an offer isn't enough
    await swap('JG', 'SC', ['2027-04-14'])
    await refused(vacation(), /Sat Apr 10, in a weekend this vacation would block/)
    await refused(request('JG', 'no_call', '2027-04-09'), /You're on call Sat Apr 10/)
    await swap('JG', 'SC', ['2027-04-10']); await vacation()
  })
  test('approval checks again, in case they took a call while the request was waiting', async () => {
    await enter('PC', { '2027-04-14': 'SC', '2027-04-10': 'SC' })
    const id = await request('JG', 'vacation', '2027-04-12', '2027-04-16')
    await swap('SC', 'JG', ['2027-04-14']); await refused(approve('PD', id), /JG is on call Wed Apr 14/)
    await swap('JG', 'SC', ['2027-04-14']); await swap('SC', 'JG', ['2027-04-10']); await refused(approve('PD', id), /Sat Apr 10, in a weekend/)
    await swap('JG', 'SC', ['2027-04-10']); assert.equal(await approve('PD', id), 'approved')
  })
})

describe('Waiting requests come first (#22)', () => {
  test("days can't be entered while a request that touches them is waiting, and the message says who decides", async () => {
    const vac = await request('JG', 'vacation', '2027-04-12', '2027-04-16')
    const call = await request('PC', 'call', '2027-04-28')
    await refused(enter('PC', { '2027-04-14': 'SC', '2027-04-28': 'SC' }),
      /JG: vacation Mon Apr 12 – Fri Apr 16 \(PD decides\)\n• PC: call Wed Apr 28 \(PD decides\)/)
    await refused(enter('MW', { '2027-04-10': 'SC' }), /JG: vacation/) // a weekend it would block
    await enter('PC', { '2027-04-20': 'SC' }) // days it doesn't touch
    await deny('PD', vac); await deny('PD', call); await enter('PC', { '2027-04-14': 'SC', '2027-04-28': 'SC' })
  })
  test('a withdrawal nobody has answered counts as waiting', async () => {
    const id = await request('JG', 'no_call', '2027-04-20'); await approve('PC', id); await withdraw('JG', id)
    await refused(enter('PC', { '2027-04-20': 'SC' }), /JG: withdraw no call Tue Apr 20 \(PC decides\)/)
    await approve('PC', id); await enter('PC', { '2027-04-20': 'JG' })
  })
})

describe('Swaps', () => {
  test('only take effect when the other person confirms', async () => {
    await enter('PC', { '2027-04-20': 'JG' })
    const id = await offer('JG', 'SC', ['2027-04-20']); assert.equal(await onCall('2027-04-20'), 'JG')
    await refused(confirm('TC', id), /not found/)
    await confirm('SC', id); assert.equal(await onCall('2027-04-20'), 'SC')
    await refused(offer('JG', 'TC', ['2027-04-20']), /only give away days you are on call/)
  })
  test('onto a day off: they have to agree to give it up, then only that day comes off, and it is logged', async () => {
    await enter('PC', { '2027-04-14': 'SC', '2027-04-10': 'SC' })
    await approve('PD', await request('JG', 'vacation', '2027-04-12', '2027-04-16'))
    const id = await offer('SC', 'JG', ['2027-04-14'])
    await refused(confirm('JG', id), /You're on vacation Wed Apr 14/)
    await refused(confirm('JG', id, ['2027-04-15']), /You're on vacation Wed Apr 14/)
    await confirm('JG', id, ['2027-04-14']); assert.equal(await onCall('2027-04-14'), 'JG')
    assert.deepEqual(await daysOff('JG', 'vacation'), ['2027-04-12', '2027-04-13', '2027-04-15', '2027-04-16'])
    assert.equal((await daysOff('JG', 'blackout')).length, 5)
    assert.deepEqual(await rows("select actor, old_row->>'day' as day from audit_log where table_name = 'unavailable_days' and action = 'DELETE'"), [{ actor: user.JG, day: '2027-04-14' }])
    await confirm('JG', await offer('SC', 'JG', ['2027-04-10']), ['2027-04-10']) // a blocked weekend works the same way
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
    await enter('PC', { '2027-12-31': 'PC', '2026-12-30': 'PC' }); assert.deepEqual(await counts('PC'), { weekdays: 0, weekends: 0, holidays: 1, total: 1 })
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
    await enter('PC', march)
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

describe('Getting in', () => {
  test("someone who isn't signed in can't do anything", async () => {
    for (const [fn, args] of [['submit_request', { p_type: 'call', p_start: '2027-04-20' }], ['import_confirmed', { p_rows: [] }], ['overrule_request', { p_id: person.JG, p_approve: true }]]) {
      await refused(callAs(db, null, fn, args), /permission denied/)
    }
  })
  test('every table has its access rules on', async () =>
    assert.deepEqual(await rows("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity"), []))
  test("the functions that skip the checks can't be called from the website", async () => {
    for (const fn of ['grant_request', 'release_request']) {
      const [{ open }] = await rows("select has_function_privilege('authenticated', oid, 'execute') or has_function_privilege('anon', oid, 'execute') as open from pg_proc where proname = $1", [fn])
      assert.equal(open, false, fn)
    }
  })
  test("a signed-in call taker can't change the schedule directly", async () => {
    await db.exec('savepoint direct')
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user.JG]); await db.exec('set local role authenticated')
    await refused(db.query("insert into assignments (day, person_id, source) values ('2027-04-20', $1, 'confirmed')", [person.JG]), /row-level security/)
    await db.exec('rollback to savepoint direct')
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
    await enter('PC', { '2027-08-18': 'SC' })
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

// Known bugs: each one describes what the app should do, and passes for as long as it doesn't do it yet.
// Fixing the bug turns its check red, as a reminder to change `knownBug('#24', ` to `test(` so it guards the fix.
const knownBug = (issue, name, check) => test(`${issue}, not fixed yet: ${name}`, async () => {
  const fixed = await check().then(() => true, () => false)
  assert.ok(!fixed, `${issue} looks fixed. In tests/rules.test.js, change knownBug('${issue}', ...) to test(...) so this rule is checked from now on.`)
})
describe('Known bugs', () => {
  knownBug('#27', 'a vacation week entered as two requests still blocks its weekends', async () => {
    for (const [a, b] of [['2027-04-12', '2027-04-14'], ['2027-04-15', '2027-04-16']]) await approve('PD', await request('JG', 'vacation', a, b))
    assert.equal((await daysOff('JG', 'blackout')).length, 5)
  })
})
