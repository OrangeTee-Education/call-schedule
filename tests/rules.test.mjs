// Checks the rules in the database by acting as each person, with exactly the permissions that person has.
// Run with: npm run rules
import { makeDatabase, START } from './database.mjs'
import { check, equal, section, finish } from './report.mjs'

const db = await makeDatabase()
const rows = async (sql, args) => (await db.query(sql, args)).rows
const people = Object.fromEntries((await rows('select initials, id, auth_user_id from people')).map((p) => [p.initials, p]))

// ---------- Helpers ----------
// Run one statement as a person: initials, a sign-in id, or 'signed out'.
async function as(who, sql, args) {
  await db.query('savepoint s')
  try {
    const out = who === 'signed out'
    await db.query(`select set_config('request.jwt.sub', $1, true)`, [out ? '' : people[who]?.auth_user_id ?? who])
    await db.query(`set local role ${out ? 'anon' : 'authenticated'}`)
    const r = await db.query(sql, args)
    await db.query('reset role')
    await db.query('release savepoint s')
    return { rows: r.rows, count: r.affectedRows || r.rows.length, value: r.rows[0] && Object.values(r.rows[0])[0] }
  } catch (e) {
    await db.query('rollback to savepoint s')
    await db.query('reset role')
    return { error: e.message }
  }
}
const today = (d) => rows('update test.clock set today = $1', [d])
const ask = (who, type, start, end = null, note = null) => as(who, 'select submit_request($1::request_type, $2::date, $3::date, $4)', [type, start, end, note])
const decide = (who, id, yes = true, note = null) => as(who, 'select decide_request($1, $2, $3)', [id, yes, note])
const withdraw = (who, id) => as(who, 'select withdraw_request($1)', [id])
const offer = (who, to, give, take = []) => as(who, 'select propose_swap($1, $2::date[], $3::date[])', [people[to].id, give, take])
const answer = (who, id, yes = true) => as(who, 'select respond_swap($1, $2)', [id, yes])
const enter = (who, days) => as(who, 'select import_confirmed($1::jsonb)', [JSON.stringify(Object.entries(days).map(([day, initials]) => ({ day, initials })))])
const request = async (id) => (await rows('select * from requests where id = $1', [id]))[0]
const daysOf = async (r) => r.error ?? (await request(r.value)).days.join(' ')
const onCall = async (day) => (await rows('select initials from assignments a join people p on p.id = a.person_id where day = $1', [day]))[0]?.initials ?? null
const blocked = async (who) => (await rows(`select day from unavailable_days where reason = 'blackout' and person_id = $1 order by day`, [people[who].id])).map((r) => r.day).join(' ')
// "weekdays/weekends/holidays/total"
const counts = async (who, scope = 'anticipated') => Object.values((await rows(
  'select weekdays, weekend_blocks, holidays, total from counts where initials = $1 and scope = $2 and year = 2027', [who, scope]))[0]).join('/')

// Every group of checks starts from the same data, and its changes are undone afterwards.
async function group(title, run) {
  section(title)
  await db.query('begin')
  try { await run() } catch (e) { check(`${title}: stopped early`, false, e.message) }
  await db.query('rollback')
}

// ---------- Checks ----------
await group('Weekend and holiday packages', async () => {
  const covers = async (type, day) => daysOf(await ask('JG', type, day))
  equal('Weekend call: Monday before, Fri-Sun, Thursday after', await covers('call', '2027-03-06'), '2027-03-01 2027-03-05 2027-03-06 2027-03-07 2027-03-11')
  equal('Weekend no call: Fri-Sun', await covers('no_call', '2027-03-20'), '2027-03-19 2027-03-20 2027-03-21')
  equal('A plain weekday is just itself', await covers('call', '2027-03-16'), '2027-03-16')
  equal('Labor Day: no Monday before the weekend', await covers('call', '2027-09-04'), '2027-09-03 2027-09-04 2027-09-05 2027-09-06 2027-09-09')
  equal('Weekend after Labor Day: no Monday', await covers('call', '2027-09-11'), '2027-09-10 2027-09-11 2027-09-12 2027-09-16')
  equal('Clicking Memorial Day itself gives the package', await daysOf(await ask('SC', 'call', '2027-05-31')), '2027-05-28 2027-05-29 2027-05-30 2027-05-31 2027-06-03')
  equal('Juneteenth (Friday)', await covers('call', '2027-06-19'), '2027-06-14 2027-06-18 2027-06-19 2027-06-20 2027-06-24')
  equal('Christmas (Friday)', await covers('call', '2027-12-25'), '2027-12-20 2027-12-24 2027-12-25 2027-12-26 2027-12-30')
  equal('Thanksgiving', await covers('call', '2027-11-25'), '2027-11-22 2027-11-25 2027-11-26 2027-11-27 2027-11-28 2027-12-02')
  equal('Weekend before Thanksgiving: no Thursday', await covers('call', '2027-11-20'), '2027-11-15 2027-11-19 2027-11-20 2027-11-21')
  equal('Veterans Day: the Thursday only', await covers('call', '2027-11-11'), '2027-11-11')
  equal('Weekend before Veterans Day: no Thursday', await covers('call', '2027-11-06'), '2027-11-01 2027-11-05 2027-11-06 2027-11-07')
  const owners = {}
  for (const r of await rows(`select f::date f, package_days(f::date, 'call') d from generate_series('2027-01-01'::date, '2027-12-24', '7 days') f`)) {
    for (const d of r.d) (owners[d] ??= []).push(r.f)
  }
  equal('No day of 2027 belongs to two weekend packages', Object.entries(owners).filter(([, f]) => f.length > 1), [])
})

await group('Requests', async () => {
  const first = await ask('JG', 'call', '2027-03-06', null, 'birthday')
  equal('A second request for the same day is refused', (await ask('JG', 'no_call', '2027-03-05')).error, /already have a request/)
  equal('So is one for the package Monday', (await ask('JG', 'call', '2027-03-01')).error, /already have a request/)
  check('Someone else can ask for the same days', !!(await ask('TC', 'call', '2027-03-06')).value)
  equal("You can't delete someone else's request", (await withdraw('TC', first.value)).error, /not found/)
  equal('You can delete your own pending request', (await withdraw('JG', first.value)).value, 'withdrawn')
  check('Then you can ask again', !!(await ask('JG', 'no_call', '2027-03-06')).value)
  let made = 0
  for (const d of ['02', '03', '09', '10', '16', '17', '23', '24', '25', '30', '31']) if ((await ask('SC', 'call', `2027-03-${d}`)).value) made++
  equal('No limit on the number of requests', made, 11)
})

await group('The deadline on the 15th', async () => {
  await today('2027-03-15')
  check('On Mar 15, April is still open', !!(await ask('JG', 'call', '2027-04-07')).value)
  const april = (await ask('JG', 'call', '2027-04-14')).value
  const may = (await ask('JG', 'call', '2027-05-05')).value
  await decide('PC', april)
  await decide('PC', may)
  await today('2027-03-16')
  equal('On Mar 16, April call is closed', (await ask('JG', 'call', '2027-04-08')).error, /closed on Mar 15/)
  equal('On Mar 16, April no call is closed', (await ask('JG', 'no_call', '2027-04-08')).error, /closed on Mar 15/)
  check('Vacation can still be requested', !!(await ask('JG', 'vacation', '2027-04-05', '2027-04-06')).value)
  equal('Approved April call is swap-only', (await withdraw('JG', april)).error, /Arrange a swap/)
  equal('Approved May call can ask to withdraw', (await withdraw('JG', may)).value, 'withdrawal_pending')
  equal('The day stays theirs until a scheduler releases it', await onCall('2027-05-05'), 'JG')
  await decide('PC', may)
  equal('Then it is released', await onCall('2027-05-05'), null)
})

await group("Weekends at a month's edge: the package follows its Friday", async () => {
  await today('2027-02-10')
  await enter('PC', { '2027-03-29': 'JG' })
  const held = await ask('SC', 'call', '2027-04-03')
  const r = await decide('PC', held.value)
  equal('A Monday someone already holds stays theirs, and the rest is approved', [r.value ?? r.error, await onCall('2027-03-29'), await onCall('2027-04-03')], ['approved', 'JG', 'SC'], 24)
  await today('2027-03-10')
  equal('Weekend of Apr 2 asked for on Mar 10 includes Mon Mar 29', await daysOf(await ask('TC', 'call', '2027-04-03')), /2027-03-29/, 24)
  await today('2027-03-20')
  equal('Sat May 1 is closed on Mar 20 (its Friday is Apr 30)', await daysOf(await ask('JG', 'call', '2027-05-01')), /closed on Mar 15/, 24)
  equal('So is no call on Sun May 2', await daysOf(await ask('MW', 'no_call', '2027-05-02')), /closed on Mar 15/, 24)
})

await group('Who approves what', async () => {
  const call = (await ask('JG', 'call', '2027-03-06')).value
  const noCall = (await ask('JG', 'no_call', '2027-03-20')).value
  const vacation = (await ask('JG', 'vacation', '2027-04-05', '2027-04-06')).value
  equal('Call goes to PC', (await request(call)).approver_role, 'call_scheduler')
  equal('Vacation goes to PD', (await request(vacation)).approver_role, 'vacation_scheduler')
  equal("A call taker can't approve their own request", (await decide('JG', call)).error, /can't decide/)
  equal("A call taker can't approve someone else's", (await decide('TC', call)).error, /can't decide/)
  equal("PC can't decide vacation", (await decide('PC', vacation)).error, /can't decide/)
  equal('PC approves call', (await decide('PC', call)).value, 'approved')
  equal('It becomes part of the schedule', await onCall('2027-03-06'), 'JG')
  equal('PC denies no call, with a note', (await decide('PC', noCall, false, 'short-staffed')).value, 'denied')
  equal('The requester sees the denial and the note', (await as('JG', 'select status, decision_note from requests where id = $1', [noCall])).rows[0], { status: 'denied', decision_note: 'short-staffed' })
  equal('PD approves vacation', (await decide('PD', vacation)).value, 'approved')
  equal("A day someone else holds can't be approved", (await decide('PC', (await ask('TC', 'call', '2027-03-06')).value)).error, /already held by JG/)

  const pcs = (await ask('PC', 'call', '2027-03-16')).value
  const pds = (await ask('PD', 'call', '2027-03-17')).value
  const pdsVacation = (await ask('PD', 'vacation', '2027-03-30')).value
  equal("PC can't decide PC's own request", (await decide('PC', pcs)).error, /can't decide/)
  equal('PD signs off PC', (await decide('PD', pcs)).value, 'approved')
  equal("PD can't decide PD's own request", (await decide('PD', pds)).error, /can't decide/)
  equal('PC signs off PD', (await decide('PC', pds)).value, 'approved')
  equal("PC signs off PD's vacation", (await decide('PC', pdsVacation)).value, 'approved')
  equal("MW can't decide MW's own request", (await decide('MW', (await ask('MW', 'call', '2027-04-20')).value)).error, /can't decide/, 28)
  equal('PC signs off MW', (await decide('PC', (await ask('MW', 'call', '2027-04-21')).value)).value, 'approved')

  const conference = (await ask('TC', 'no_call', '2027-05-12', null, 'conference')).value
  equal('Other time off stays pending until PC confirms it', (await request(conference)).status, 'pending')
  await decide('PC', conference)
  equal('Then it is firm', (await rows(`select reason from unavailable_days where day = '2027-05-12'`)).map((r) => r.reason), ['no_call'])
})

await group("Overruling a decision that's already made", async () => {
  const decided = async (day, yes) => { const id = (await ask('SC', 'call', day)).value; await decide('PC', id, yes); return id }
  const result = async (who, id, yes) => { const r = await decide(who, id, yes); return r.value ?? r.error }
  equal("PD reverses PC's approval", await result('PD', await decided('2027-04-13', true), false), 'denied', 23)
  equal('...and the day is released', await onCall('2027-04-13'), null, 23)
  equal("PD reverses PC's denial", await result('PD', await decided('2027-04-14', false), true), 'approved', 23)
  equal("MW reverses PC's approval", await result('MW', await decided('2027-04-20', true), false), 'denied', 23)
  const vacation = (await ask('SC', 'vacation', '2027-05-04')).value
  await decide('PD', vacation)
  check("PC can't reverse a vacation decision", !!(await decide('PC', vacation, false)).error)
  equal("MW reverses PD's vacation approval", await result('MW', vacation, false), 'denied', 23)
  check("A call taker can't overrule", !!(await decide('TC', await decided('2027-04-21', true), false)).error)
})

await group('Weekends blocked by vacation', async () => {
  const vacation = async (who, start, end) => decide('PD', (await ask(who, 'vacation', start, end)).value)
  await vacation('JG', '2027-03-15', '2027-03-19')
  equal('One full week blocks the weekend before and after', await blocked('JG'), '2027-03-12 2027-03-13 2027-03-14 2027-03-20 2027-03-21')
  await vacation('SC', '2027-03-15', '2027-03-26')
  equal('Two weeks in a row cover three weekends', (await rows('select distinct day from unavailable_days where person_id = $1 and extract(isodow from day) > 5', [people.SC.id])).length, 6)
  await vacation('TC', '2027-03-16', '2027-03-19')
  equal('A partial week blocks nothing', await blocked('TC'), '')
  await vacation('PC', '2027-04-05', '2027-04-07')
  await vacation('PC', '2027-04-08', '2027-04-09')
  equal('A full week entered as two requests blocks them too', await blocked('PC'), '2027-04-02 2027-04-03 2027-04-04 2027-04-10 2027-04-11', 27)
  const call = (await ask('MW', 'call', '2027-05-08')).value
  await vacation('MW', '2027-05-10', '2027-05-14')
  equal("Call on a blocked weekend can't be approved", (await decide('PC', call)).error, /off on/)
})

await group("Nobody is put on call on a day they're off", async () => {
  await decide('PD', (await ask('JG', 'vacation', '2027-04-12', '2027-04-16')).value)
  const month = await enter('PC', { '2027-04-07': 'TC', '2027-04-10': 'JG', '2027-04-14': 'JG' })
  check('Entering a month with a conflict is refused', !!month.error, JSON.stringify(month.value), 22)
  equal('...and none of it is saved', [await onCall('2027-04-07'), await onCall('2027-04-14')], [null, null], 22)

  await enter('PC', { '2027-04-28': 'MW', '2027-04-29': 'MW', '2027-08-07': 'TC' })
  await decide('PC', (await ask('TC', 'no_call', '2027-04-28')).value)
  check("Offering someone a day they're off is refused", !!(await offer('MW', 'TC', ['2027-04-28'])).error, 'the offer went through', 22)
  const swap = await offer('MW', 'TC', ['2027-04-29'])
  await decide('PC', (await ask('TC', 'no_call', '2027-04-29')).value)
  check("Confirming one is refused if they're off by then", !!(await answer('TC', swap.value)).error, 'the swap went through', 22)
  const vacation = await decide('PD', (await ask('TC', 'vacation', '2027-08-09', '2027-08-13')).value)
  equal("Vacation isn't approved while they hold call in a weekend it blocks", vacation.error ?? vacation.value, /Aug 7/, 22)
})

await group('Swaps and weekend credit', async () => {
  const day = await offer('MW', 'TC', ['2027-07-03'])
  equal('Nothing moves until the other person confirms', await onCall('2027-07-03'), 'MW')
  equal("The person offering can't confirm it", (await answer('MW', day.value)).error, /not found/)
  equal("Nor can a third person", (await answer('SC', day.value)).error, /not found/)
  equal('The other person confirms', (await answer('TC', day.value)).value, 'confirmed')
  equal('The day moves', await onCall('2027-07-03'), 'TC')
  equal('2 of 3 weekend days is 0.67', (await counts('MW')).split('/')[1], '0.67')
  equal('1 of 3 adds 0.33', (await counts('TC')).split('/')[1], '2.33')
  equal('JG before covering Jul 5', await counts('JG'), '1/1/1/4')
  await answer('JG', (await offer('MW', 'JG', ['2027-07-05'])).value)
  equal('Covering a Monday holiday: one holiday credit, no weekend credit', await counts('JG'), '1/1/2/5')
  equal('A Friday holiday counts as a holiday and as weekend', (await rows(`select is_holiday, weekend_credit > 0 weekend from day_credits where day = '2027-06-18'`))[0], { is_holiday: true, weekend: true })
  equal("You can't give away a day you don't hold", (await offer('JG', 'TC', ['2027-06-18'])).error, /only give away/)
  await answer('SC', (await offer('PD', 'SC', ['2027-06-14'], ['2027-11-11'])).value)
  equal('A two-way swap moves both days', [await onCall('2027-06-14'), await onCall('2027-11-11')], ['SC', 'PD'])
  equal('A swap can be declined', (await answer('PC', (await offer('SC', 'PC', ['2027-01-15'])).value, false)).value, 'declined')
  equal('PC sees every swap', (await as('PC', 'select * from swaps')).rows.length, 4)
  equal('The audit log has every step (4 offers, 4 answers)', (await as('JG', `select * from audit_log where table_name = 'swaps'`)).rows.length, 8)
})

await group('Counts', async () => {
  const signUps = { JG: '1/1/1/4', MW: '1/1/1/5', PC: '0/0/0/0', PD: '3/2/2/10', SC: '2/2/3/11', TC: '2/2/2/10' }
  for (const who in signUps) equal(`Holiday sign-ups for ${who} (weekdays/weekends/holidays/total)`, await counts(who), signUps[who])
  // Make up a whole month and tally it here, separately from the database.
  const order = Object.keys(signUps)
  const tally = Object.fromEntries(order.map((who) => [who, [0, 0, 0, 0]]))
  const march = {}
  for (let d = 1; d <= 31; d++) {
    const date = new Date(Date.UTC(2027, 2, d))
    const weekday = date.getUTCDay() >= 1 && date.getUTCDay() <= 4
    const who = weekday ? order[(d * 5) % 6] : order[Math.floor((d + 2) / 7) % 6]
    march[date.toISOString().slice(0, 10)] = who
    tally[who][3]++
    if (weekday) tally[who][0]++
    else tally[who][1] += 1 / 3
  }
  await enter('PC', march)
  for (const who of order) equal(`March matches a separate tally for ${who}`, await counts(who, 'actual'), tally[who].map((n) => +n.toFixed(2)).join('/'))
  const before = await counts('JG', 'actual')
  await enter('PC', { '2027-12-31': 'PC', '2026-12-28': 'JG' })
  equal('A 2026 day never counts toward 2027', await counts('JG', 'actual'), before)
  equal('Fri Dec 31, 2027 is a call day and a holiday, not a weekend', (await rows(`select is_holiday, weekend_credit, yr from day_credits where day = '2027-12-31'`))[0], { is_holiday: true, weekend_credit: 0, yr: 2027 })
  equal("A call taker can't enter a month", (await enter('JG', {})).error, /Only the call scheduler/)
})

await group('Permissions', async () => {
  const tables = (await rows(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v') order by 1`)).map((r) => r.relname)
  equal('Row-level security is on for every table', (await rows(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)).map((r) => r.relname), [])
  for (const t of tables) equal(`Signed out: can't read ${t}`, (await as('signed out', `select * from ${t}`)).error, /permission denied/)
  equal("Signed out: can't make a request", (await ask('signed out', 'call', '2027-03-06')).error, /permission denied/)

  const signUp = async (email, initials) => (await rows('insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id', [email, { initials }]))[0].id
  const approve = (who, user) => as(who, 'select decide_account((select id from account_requests where auth_user_id = $1), true)', [user])
  const newcomer = await signUp('new@test.local', 'ZZ')
  for (const t of tables) equal(`Waiting for approval: sees nothing in ${t}`, (await as(newcomer, `select * from ${t}`)).rows?.length, 0)
  equal("Waiting for approval: can't make a request", (await ask(newcomer, 'call', '2027-03-06')).error, /not linked/)
  equal('Waiting for approval: sees that they are waiting', (await as(newcomer, 'select my_account_request()')).value?.status, 'pending')

  const id = (await ask('JG', 'call', '2027-03-09')).value
  const tries = {
    'approve a request directly': `update requests set status = 'approved' where id = '${id}'`,
    "delete someone else's request": `delete from requests where id = '${id}'`,
    'change who is on call': `update assignments set person_id = '${people.TC.id}'`,
    'clear the audit log': 'delete from audit_log',
    "change someone's email": `update people set email = 'x' where initials = 'PC'`,
    'become an admin': `insert into user_roles values ('${people.TC.id}', 'admin')`,
    'make a request as someone else': `insert into requests (person_id, type, days, approver_role) values ('${people.JG.id}', 'call', '{2027-03-10}', 'call_scheduler')`,
    'send an email': `select send_email('a', 'b', 'c')`,
  }
  for (const [what, sql] of Object.entries(tries)) {
    const r = await as('TC', sql)
    check(`Call taker: can't ${what}`, !!r.error || r.count === 0, JSON.stringify(r))
  }
  equal("Call taker: can't approve accounts", (await approve('TC', newcomer)).error, /Only PC, PD/)
  equal('PD approves an account', (await approve('PD', newcomer)).value, 'approved')
  const second = await signUp('jg2@test.local', 'JG')
  equal('Initials that already have an account are refused', (await approve('PC', second)).error, /already linked/)
  await rows(`update people set auth_user_id = null, email = null where initials = 'JG'`)
  await approve('PC', second)
  equal("A new account gets its initials' holiday commitments", (await as(second, 'select count(*) from assignments where person_id = my_person_id()')).value, 4)
})

console.log(`\n("Today" was ${START} unless a check changed it.)`)
finish()
await db.close()
