// The same rules, seen the way people see them: signs in to the app in a browser and clicks (or taps) through it.
// BROWSER picks the browser (#53): chrome (the default: Chrome, or Edge if there's no Chrome), firefox, webkit (Safari's
// engine), or iphone (WebKit as an iPhone 13: 390 px wide, touch, mobile). The iphone run is only the checks with (phone)
// in their name, and those tap instead of clicking there. Run with npm run test:app, test:firefox, test:webkit, test:iphone,
// or test:browsers for all four. Firefox and WebKit need `npx playwright-core install firefox webkit` once.
// Everything happens in a throwaway database. If a check fails, tests/screenshots shows every open page.
import { after, afterEach, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inflateSync } from 'node:zlib'
import { chromium, devices, firefox, webkit } from 'playwright-core'
import { createServer } from 'vite'
import { openDatabase, callAs, TODAY } from './support/database.js'
import { startSupabase } from './support/supabase-server.js'
import { buildSite, PRETEND, startSite } from './support/site.js'
import { fillMonth } from './support/fill.js'
import { dayList, sentAt } from '../src/dates.js'
import { PHONE as PHONE_WIDTHS } from '../src/phone.js'
import { namesIn, pictureOf, saidIn, SCREENS, TASKS } from '../src/howTo.js'

const NOW = new Date(`${TODAY}T12:00:00`)
delete process.env.TEST_DATABASE_URL // the app checks always use the built-in database
const BROWSER = process.env.BROWSER || 'chrome'
// Each browser keeps its own pictures, so running all four doesn't wipe the ones from before.
const SHOTS = fileURLToPath(new URL(`./screenshots/${BROWSER}/`, import.meta.url))
const TOUR = fileURLToPath(new URL(`./screenshots/tour/${BROWSER}/`, import.meta.url))
const PHONE = 390 // px: a phone-sized screen, as wide as an iPhone 13. In the iphone run, these pages are an iPhone 13.
const SMALL = 360 // px: a small Android phone (#11). In the iphone run, the same iPhone with a narrower screen.
const touch = new WeakSet() // pages on a touch screen, where tap() taps

let db, supabase, built, site, browser, address, problems, pages, now
before(async () => { for (const dir of [SHOTS, TOUR]) rmSync(dir, { recursive: true, force: true }); built = buildSite(); browser = await openBrowser() })
after(() => { built?.remove(); return browser?.close() })

async function openBrowser() {
  const options = { headless: !process.env.SHOW_BROWSER, slowMo: process.env.SHOW_BROWSER ? 600 : 0 }
  if (BROWSER === 'chrome') {
    for (const channel of ['chrome', 'msedge']) {
      try { return await chromium.launch({ channel, ...options }) } catch { /* try the next one */ }
    }
    throw new Error('These checks need Chrome or Edge installed.')
  }
  const engine = { firefox, webkit, iphone: webkit }[BROWSER]
  if (!engine) throw new Error(`BROWSER=${BROWSER}: it can be chrome, firefox, webkit or iphone.`)
  try { return await engine.launch(options) } catch (e) {
    if (/Executable doesn't exist/.test(e.message)) throw new Error(`Playwright's ${engine.name()} isn't installed. Run this once: npx playwright-core install firefox webkit`)
    throw e
  }
}

// Each check gets a new database with the 2027 starting schedule.
beforeEach(async () => {
  problems = []; pages = {}; now = NOW
  db = await openDatabase()
  supabase = await startSupabase(db, () => now.getTime())
  process.env.VITE_SUPABASE_URL = supabase.url // for the practice copy, which runs from the code; comes before anything in .env
  process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'test'
  site = await startSite(built.dir, supabase.url)
  address = site.url
})
afterEach(async (t) => {
  if (t.passed === false || problems.length) {
    mkdirSync(SHOTS, { recursive: true })
    for (const [who, page] of Object.entries(pages)) await page.screenshot({ path: `${SHOTS}${t.name.replace(/[^\w ]/g, '').slice(0, 60)} - ${who}.png` }).catch(() => {})
  }
  for (const page of Object.values(pages)) await page.context().close()
  await site?.close(); await supabase?.close(); await db?.close()
  assert.deepEqual(problems, [])
})

// ---------- What people do ----------
// Move today, in the app and the database. Do it before signing anyone in.
async function itIs(day) {
  now = new Date(`${day}T12:00:00`)
  await db.query("select set_config('test.today', $1, false)", [day])
}
async function openApp(who, width = 1360, path = '') {
  const iphone = BROWSER === 'iphone' && width <= PHONE
  const page = await (await browser.newContext(iphone ? { ...devices['iPhone 13'], ...(width === SMALL && { viewport: { width, height: 640 } }) } : { viewport: { width, height: 900 } })).newPage()
  if (iphone) touch.add(page)
  page.setDefaultTimeout(10_000)
  await page.clock.setFixedTime(now)
  page.on('pageerror', (e) => problems.push(`${who}: ${e.message}`))
  // The real project must never be touched from here.
  await page.route(/supabase\.co/, (r) => { problems.push(`tried to reach ${r.request().url()}`); return r.abort() })
  pages[who] = page
  await page.goto(address + path)
  return page
}
async function enterPassword(page, who) {
  await page.fill('input[type=email]', `${who.toLowerCase()}@test`)
  await page.fill('input[type=password]', 'not-a-real-one')
  await page.keyboard.press('Enter')
}
async function signIn(who, width) {
  const page = await openApp(who, width)
  await enterPassword(page, who)
  await page.waitForSelector('.topbar')
  return page
}
// A tap on a touch screen, a click everywhere else.
const tap = (locator) => touch.has(locator.page()) ? locator.tap() : locator.click()
// On a phone, every page is inside the Menu button (#11).
async function openMenu(page) {
  const menu = page.locator('.menu-btn')
  if (await menu.count() && await menu.getAttribute('aria-expanded') === 'false') await tap(menu)
}
async function tab(page, name) { await openMenu(page); await tap(page.locator(`.nav-link:has-text("${name}")`)) }
const refresh = async (page) => { await page.reload(); await page.waitForSelector('.topbar') }
const see = (page, text) => page.getByText(text).first().waitFor()
const button = (page, name) => page.getByRole('button', { name, exact: true })
const day = (page, label) => page.locator(`.day:not(.out)[aria-label*="${label},"]`) // the comma keeps Dec 2 from matching Dec 20
async function month(page, name) {
  await tab(page, 'Calendar')
  for (let i = 0; i < 15; i++) {
    const shown = await page.innerText('h1')
    if (shown === name) return
    await tap(page.locator(`[aria-label="${new Date(`1 ${shown}`) < new Date(`1 ${name}`) ? 'Next' : 'Previous'} month"]`))
  }
  throw new Error(`Couldn't find ${name}`)
}
// Vacation on the calendar (#40): Request vacation on the first day, then click each other day once, changing months if need be.
const monthOf = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
const vacCard = (page) => page.locator('.vac-card')
const sendVacation = (page) => vacCard(page).getByRole('button', { name: /^Send \d+ days?$/ })
async function startVacation(page, from, name = 'Request vacation') {
  await month(page, monthOf(from)); await tap(cell(page, from).locator('.dn')); await tap(button(page, name)); await vacCard(page).waitFor()
}
async function pickVacation(page, from, to, name) {
  await startVacation(page, from, name)
  for (let t = Date.parse(from) + 864e5; t <= Date.parse(to); t += 864e5) {
    const iso = new Date(t).toISOString().slice(0, 10)
    if (await page.innerText('h1') !== monthOf(iso)) await tap(page.locator('[aria-label="Next month"]'))
    await tap(cell(page, iso).locator('.dn'))
  }
}
async function askVacation(page, from, to) {
  await pickVacation(page, from, to)
  await tap(sendVacation(page)); await see(page, 'Vacation request sent for'); await tap(button(page, 'Done'))
}
// Requests are decided on the calendar (#44): each one on the Approvals page opens its tag there.
const shows = (page) => page.getByRole('button', { name: /^Show .+ on the calendar$/ })
const deciding = (page) => page.locator('.day-popup .decide')
const pill = (page, label, text) => day(page, label).locator('.chip.opens', { hasText: text })
const outcome = (page) => page.locator('.day-popup .result.top')
// A swap offer is confirmed or declined on the calendar (#75): My requests lists it, with a button that opens it there.
async function openOffer(page, nth = 0) { await tab(page, 'My requests'); await tap(shows(page).nth(nth)); await deciding(page).waitFor() }
async function answerOffer(page, name) { await tap(button(deciding(page), name)); await outcome(page).locator('.ok').waitFor() }
async function openFirst(page) {
  await refresh(page); await tab(page, 'Approvals'); await shows(page).first().click(); await deciding(page).waitFor()
}
async function approveAll(page) {
  await refresh(page); await tab(page, 'Approvals')
  while (await shows(page).count()) {
    await shows(page).first().click(); await button(deciding(page), 'Approve').click(); await outcome(page).locator('.ok').waitFor()
    await tab(page, 'Approvals')
  }
  await see(page, 'Nothing is waiting for you.')
}
// Straight onto the schedule as confirmed days, for setting up a check. Pages already open need a refresh to see them.
async function confirmDays(days) {
  await Promise.all(Object.entries(days).map(([d, who]) => db.query(
    "insert into assignments (day, person_id, source) select $1, id, 'confirmed' from people where initials = $2 on conflict (day) do update set person_id = excluded.person_id, source = 'confirmed'", [d, who])))
  await noNews()
}
// Setting up isn't news: the number on My requests starts again from here (#84), the way it does at launch.
const noNews = () => db.query('update entries_start set after_id = (select coalesce(max(id), 0) from audit_log)')
// Building a month on the calendar (#32)
async function build(page, name) {
  await month(page, name)
  await tap(page.getByRole('button', { name: new RegExp(`^(Build|Continue building|Change) ${name.split(' ')[0]}$`) }))
  await page.locator('.build-bar').waitFor()
}
const cell = (page, iso) => page.locator(`.day[data-day="${iso}"]`)
const pick = (page, who) => page.locator('.day-popup .pick', { has: page.locator('b', { hasText: new RegExp(`^${who}$`) }) })
async function put(page, iso, who, { just = false } = {}) {
  await tap(cell(page, iso).locator('.dn')) // the date, not a tag
  if (just) await tap(page.locator('.day-popup .radios label', { hasText: /^ ?Just / }))
  await tap(pick(page, who)); await page.locator('.day-popup').waitFor({ state: 'detached' })
}
// Finish a draft the quick way: every open day of the month to someone who isn't off then, as a scheduler would.
async function finishDraft(who, monthIso) {
  const { rows: [me] } = await db.query('select id from people where initials = $1', [who])
  const { rows: [had] } = await db.query('select days from month_drafts where person_id = $1 and month = $2', [me.id, monthIso])
  const days = await fillMonth(db, monthIso, had?.days ?? {})
  await db.query("insert into month_drafts (person_id, month, days) values ($1, $2, $3) on conflict (person_id, month) do update set days = excluded.days", [me.id, monthIso, JSON.stringify(days)])
}
const saveButton = (page) => page.locator('.build-bar .btn.primary', { hasText: /^Save / })
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) // 0: no sideways scrolling

test('asking for time off while on call: told to swap first', async () => {
  const mw = await signIn('MW')
  await pickVacation(mw, '2027-07-06', '2027-07-08')
  await see(mw, "You're on call Thu Jul 8. That call has to go first")
  await button(vacCard(mw), 'Send 2 days').waitFor(); assert.deepEqual(await marked(mw, 'pick'), ['2027-07-06', '2027-07-07'], 'the day on call is not picked'); await button(mw, 'Cancel').click()
  await month(mw, 'July 2027'); await day(mw, 'Jul 8').click()
  await see(mw, 'To request no call here, swap your call on Thu Jul 8 with someone first.')
  assert.ok(await button(mw, 'Request no call').isDisabled())
  await see(mw, 'To ask for vacation on this day, swap this call with someone first.'); assert.equal(await button(mw, 'Request vacation').count(), 0)
})

test("a waiting request holds up the month, then the approved vacation keeps that person off it", async () => {
  const jg = await signIn('JG'); await askVacation(jg, '2027-04-12', '2027-04-16')
  const pc = await signIn('PC'); await month(pc, 'April 2027')
  await see(pc, '1 request to decide before April can be saved')
  assert.match(await pc.innerText('.todo'), /JG vacation · Mon Apr 12 – Fri Apr 16/)
  assert.equal(await shows(pc).count(), 1, 'any scheduler can decide it (#44)')
  await month(jg, 'April 2027'); assert.equal(await jg.locator('.todo').count(), 0, 'call takers get no notice')

  await build(pc, 'April 2027'); await see(pc, 'Decide this request before you can save')
  assert.match(await pc.innerText('.build-bar .todo'), /JG vacation · Mon Apr 12 – Fri Apr 16/)
  await finishDraft('PC', '2027-04-01'); await refresh(pc); await build(pc, 'April 2027'); await see(pc, '33 of 33 days filled') // Mon Mar 29 to Thu May 6, without Thu Apr 1
  assert.ok(await saveButton(pc).isDisabled(), 'every day is filled, but a request is waiting')

  await approveAll(await signIn('PD')); await refresh(pc); await build(pc, 'April 2027')
  await cell(pc, '2027-04-14').locator('.dn').click()
  assert.ok(await pick(pc, 'JG').isDisabled()); await see(pc, "Can't: on vacation Wed Apr 14")
  await button(pc, 'Close').click(); await cell(pc, '2027-04-17').locator('.dn').click()
  assert.ok(await pick(pc, 'JG').isDisabled()); await see(pc, 'off for the weekend around a vacation Sat Apr 17')
})

test('a page that is out of date is still refused when saving, and shows why (#32)', async () => {
  await finishDraft('PC', '2027-05-01')
  const pc = await signIn('PC'); await build(pc, 'May 2027')
  await see(pc, 'ready to save'); assert.ok(await saveButton(pc).isEnabled()) // the draft shows a moment after the bar does
  await askVacation(await signIn('TC'), '2027-05-05', '2027-05-05')
  await saveButton(pc).click(); await button(pc, 'Save and show everyone').click()
  await see(pc, "Nothing was saved. May 2027 isn't ready yet."); await see(pc, 'TC: vacation Wed May 5')
  await see(pc, 'Decide this request before you can save') // the refusal brought the page up to date
  assert.equal(await db.query("select 1 from month_saves").then((r) => r.rows.length), 0)
})

test('a swap onto a vacation day: both are warned, and only that day comes off', async () => {
  const jg = await signIn('JG'); await askVacation(jg, '2027-07-07', '2027-07-09')
  const mw = await signIn('MW'); await approveAll(mw)
  await month(mw, 'July 2027'); await day(mw, 'Jul 8').click()
  await mw.selectOption('.swap-box select', { label: 'JG (off)' }); await see(mw, 'JG is on vacation Thu Jul 8')
  await button(mw, 'Ask JG to take it').click(); await see(mw, 'Asked JG to take Thu Jul 8.')
  await refresh(jg); await openOffer(jg); await see(jg, "You're on vacation Thu Jul 8. If you confirm, you're on call Thu Jul 8 and no longer off then. The rest of your time off stays.")
  await answerOffer(jg, 'Give up Thu Jul 8 and confirm'); await tab(jg, 'My requests'); await see(jg, "You are no longer off Thu Jul 8, because of a call taken in a swap")
  await month(jg, 'July 2027')
  assert.match(await day(jg, 'Jul 8').innerText(), /JG/); assert.doesNotMatch(await day(jg, 'Jul 8').innerText(), /vacation/)
  assert.match(await day(jg, 'Jul 7').innerText(), /JG vacation\s*\(approved\)/)
  await refresh(mw); await pickVacation(mw, '2027-07-06', '2027-07-09'); assert.ok(await button(vacCard(mw), 'Send 4 days').isEnabled(), 'having swapped, MW can ask')
})

test('requesting and deleting call from the calendar, and approving it', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 24').click()
  await see(jg, 'A call request here covers Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29.')
  await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  assert.match(await day(jg, 'Apr 19').innerText(), /JG call/)
  await button(jg, 'Delete request').click(); await button(jg, 'Delete all 5 days').click(); await see(jg, 'Request deleted.')
  assert.doesNotMatch(await day(jg, 'Apr 19').innerText(), /JG call/)
  await button(jg, 'Done').click(); await day(jg, 'Apr 20').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  await approveAll(await signIn('PC')); await refresh(jg); await month(jg, 'April 2027')
  assert.match(await day(jg, 'Apr 20').getAttribute('aria-label'), /on call JG/)
})

test('signing up for a holiday: the whole package shows, and approving it fills the schedule', async () => {
  const tc = await signIn('TC'); await month(tc, 'November 2027')
  assert.match(await day(tc, 'Nov 25').innerText(), /Open/)
  await day(tc, 'Nov 25').click()
  await see(tc, 'A call request here covers Mon Nov 22, Thu Nov 25 – Sun Nov 28, Thu Dec 2.')
  await button(tc, 'Request call').click(); await see(tc, 'Call request sent')
  await approveAll(await signIn('PC')); await refresh(tc); await month(tc, 'November 2027')
  for (const d of ['Nov 22', 'Nov 25', 'Nov 26', 'Nov 27', 'Nov 28']) assert.match(await day(tc, d).getAttribute('aria-label'), /on call TC/, d)
  for (const d of ['Nov 23', 'Nov 24']) assert.match(await day(tc, d).innerText(), /Open/, d)
  await month(tc, 'December 2027'); assert.match(await day(tc, 'Dec 2').getAttribute('aria-label'), /on call TC/)
})

test('creating an account: it waits until someone approves it, then opens with those initials', async () => {
  const page = await openApp('NN')
  await button(page, 'Create an account').click()
  await page.getByLabel('Your name').fill('New Person')
  await page.getByLabel('Initials you go by').fill('nn')
  await page.getByLabel('Email for messages').fill('nn@test')
  await page.getByLabel('Password').fill('not-a-real-one')
  await button(page, 'Create account').click(); await see(page, 'Almost done')
  await button(page, 'Back to sign in').click()
  await enterPassword(page, 'NN'); await see(page, 'waiting for a scheduler to approve it')
  assert.equal(await page.locator('.cal').count(), 0, 'no calendar while waiting')
  const pd = await signIn('PD'); await tab(pd, 'Approvals'); await see(pd, 'New Person')
  await button(pd, 'Approve').click(); await pd.getByText('New Person').waitFor({ state: 'detached' })
  await refresh(page); assert.match(await page.innerText('.whoami'), /NN/)
})

test("a weekend at a month's edge shows its Friday's deadline, and covers every day until then (#24)", async () => {
  await itIs('2027-03-15')
  const jg = await signIn('JG'); await month(jg, 'May 2027'); await day(jg, 'May 1').click()
  await see(jg, 'A call request here covers Mon Apr 26, Fri Apr 30 – Sun May 2, Thu May 6.')
  await see(jg, 'Requests for the weekend of Fri Apr 30 close Monday, Mar 15.')
  await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  assert.match(await day(jg, 'May 2').innerText(), /JG call/)

  await itIs('2027-03-16')
  const sc = await signIn('SC'); await month(sc, 'May 2027'); await day(sc, 'May 1').click()
  await see(sc, 'Requests for the weekend of Fri Apr 30 closed Monday, Mar 15. Changes to call now happen through swaps.')
  assert.equal(await button(sc, 'Request call').count() + await button(sc, 'Request no call').count(), 0)
  await button(sc, 'Close').click(); await day(sc, 'May 4').click()
  await see(sc, 'Requests for this month close Thursday, Apr 15.'); assert.ok(await button(sc, 'Request call').isEnabled())
})

test('a Monday before that is already taken: the pop-up and Approvals say who keeps it (#24)', async () => {
  await confirmDays({ '2027-03-29': 'SC' })
  await itIs('2027-03-10')
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 3').click()
  await see(jg, 'A call request here covers Fri Apr 2 – Sun Apr 4, Thu Apr 8. SC already has Mon Mar 29 and keeps it.')
  await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  await approveAll(await signIn('PC')); await refresh(jg); await month(jg, 'April 2027')
  for (const d of ['Apr 2', 'Apr 3', 'Apr 4', 'Apr 8']) assert.match(await day(jg, d).getAttribute('aria-label'), /on call JG/)

  // Taken while the request is waiting: JG asks for a whole weekend, then TC gets its Monday. (Asking for a Monday
  // now asks for its whole weekend, so TC's Monday goes straight onto the schedule here.)
  await day(jg, 'Apr 24').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  await db.query("insert into assignments (day, person_id, source) select '2027-04-19', id, 'confirmed' from people where initials = 'TC'")
  const pc2 = pages.PC; await openFirst(pc2)
  await see(pc2, 'Weekend package: TC already has Mon Apr 19 and keeps it; approving gives JG the other days')
  await button(deciding(pc2), 'Approve').click(); await see(pc2, 'Approved. JG is on call Fri Apr 23 – Sun Apr 25, Thu Apr 29.')
  await month(pc2, 'April 2027'); assert.match(await day(pc2, 'Apr 19').getAttribute('aria-label'), /on call TC/)
})

test('withdrawing a weekend whose Monday is already on a finished schedule (#24)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 3').click()
  await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const pc = await signIn('PC'); await approveAll(pc)
  await confirmDays({ '2027-03-29': 'JG' })
  await refresh(jg); await tab(jg, 'My requests'); await openSettled(jg); await button(jg, 'Ask to withdraw').click() // the set-up settled it (#84)
  await see(jg, "You keep Mon Mar 29, because that's already on the finished schedule.")
  await jg.locator('.confirm .danger').click(); await see(jg, 'Waiting for a scheduler to decide')
  await openFirst(pc); await see(pc, 'JG · withdraw call')
  await see(pc, 'Releasing them opens Fri Apr 2 – Sun Apr 4, Thu Apr 8. JG keeps Mon Mar 29, which is on the finished schedule.')
  await button(deciding(pc), 'Release days').click(); await see(pc, 'Released. Fri Apr 2 – Sun Apr 4, Thu Apr 8 are open again.')
  await month(pc, 'March 2027'); assert.match(await day(pc, 'Mar 29').getAttribute('aria-label'), /on call JG/)
  await month(pc, 'April 2027'); assert.doesNotMatch(await day(pc, 'Apr 3').getAttribute('aria-label'), /JG/)
})

test('PD overrules a call PC approved, from the calendar: shows what changes first, then the calendar and counts follow (#23)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 24').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const pc = await signIn('PC'); await approveAll(pc); await confirmDays({ '2027-04-19': 'JG' })
  const total = (page) => page.locator('.side .t tr', { hasText: 'JG' }).locator('td').last().innerText()
  const mw = await signIn('MW'); const pd = await signIn('PD'); await month(pd, 'April 2027'); assert.equal(await total(pd), '9')

  await day(pd, 'Apr 24').locator('.dn').click(); await see(pd, 'Approved by PC'); await button(pd, 'Take back approval').click() // the date, not the tag
  await see(pd, 'Opens up Fri Apr 23 – Sun Apr 25, Thu Apr 29. Nobody will be on call then.')
  await see(pd, "Mon Apr 19 won't change: on the finished schedule, so JG keeps it.")
  await see(pd, 'JG goes from 9 to 5 call days in 2027.')
  await pd.locator('.day.preview').nth(3).waitFor(); assert.equal(await pd.locator('.day.preview').count(), 4, 'the days that would open up are outlined')
  await button(pd, 'Leave as is').click(); await pd.locator('.day.preview').first().waitFor({ state: 'detached' }); assert.match(await day(pd, 'Apr 24').getAttribute('aria-label'), /on call JG/)
  await button(pd, 'Take back approval').click(); await pd.locator('.confirm input').fill('Need JG another week'); await pd.locator('.confirm .danger').click()
  await see(pd, "Approval taken back. JG's request is now denied.")
  assert.match(await day(pd, 'Apr 24').getAttribute('aria-label'), /open/); assert.match(await day(pd, 'Apr 19').getAttribute('aria-label'), /on call JG/); assert.equal(await total(pd), '5')

  await refresh(jg); await tab(jg, 'My requests'); await see(jg, 'Denied by PD'); await see(jg, 'Need JG another week'); await see(jg, "You're still on call Mon Apr 19.")
  await refresh(mw); await month(mw, 'April 2027'); await day(mw, 'Apr 24').click(); await see(mw, "The chair's decision is final."); assert.equal(await button(mw, 'Approve after all').count(), 0)
  await refresh(pc); await month(pc, 'April 2027'); await day(pc, 'Apr 24').click(); await see(pc, 'Saturday, Apr 24'); assert.equal(await pc.getByText('Already decided').count(), 0, 'PC has nothing to overrule with')
})

test('a denied request can be found on its day and approved after all, unless something is in the way (#23)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 20').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const pc = await signIn('PC'); await openFirst(pc); await button(deciding(pc), 'Deny').click(); await see(pc, "Denied. JG's call request is off the calendar.")
  const mw = await signIn('MW'); await month(mw, 'April 2027'); await day(mw, 'Apr 20').click(); await see(mw, 'Denied by PC')
  await button(mw, 'Approve after all').click(); await see(mw, 'Puts JG on call Tue Apr 20.'); await button(mw, 'Approve').click(); await see(mw, "Approved. JG's request was denied before.")
  assert.match(await day(mw, 'Apr 20').getAttribute('aria-label'), /on call JG/)
  await button(mw, 'Take back approval').click(); await mw.locator('.confirm .danger').click(); await see(mw, 'Approval taken back')
  await confirmDays({ '2027-04-20': 'SC' })
  await refresh(mw); await month(mw, 'April 2027'); await day(mw, 'Apr 20').click(); await button(mw, 'Approve after all').click()
  await see(mw, "This can't be approved now:"); await see(mw, 'One person per day: Tue Apr 20 is already held by SC'); assert.equal(await button(mw, 'Approve').count(), 0)
})

test("MW's own request waits for PC, and an approved vacation isn't overruled as a whole (#23, #28, #54)", async () => {
  const mw = await signIn('MW'); await month(mw, 'April 2027'); await day(mw, 'Apr 20').click(); await button(mw, 'Request call').click(); await see(mw, 'Call request sent')
  await tab(mw, 'Approvals'); await see(mw, 'Nothing is waiting for you.'); await tab(mw, 'Calendar'); await month(mw, 'April 2027')
  assert.match(await mw.innerText('.todo'), /MW call · Tue Apr 20 · your own, another scheduler decides/); assert.equal(await mw.locator('.todo button').count(), 0)
  await askVacation(await signIn('JG'), '2027-05-05', '2027-05-05'); await approveAll(mw)
  const pd = await signIn('PD'); await month(pd, 'May 2027'); await day(pd, 'May 5').click()
  await see(pd, 'Approved by MW'); assert.equal(await button(pd, 'Take back approval').count(), 0); assert.equal(await takeLink(pd, 'JG').count(), 1)
  await approveAll(await signIn('PC')); await refresh(mw); await month(mw, 'April 2027'); await day(mw, 'Apr 20').click(); await see(mw, 'Approved by PC')
  assert.equal(await button(mw, 'Take back approval').count(), 0)
})

test('a Monday-holiday weekend shows the Monday before it, on the calendar and in the pop-up (#45)', async () => {
  // MW signed up for the Fourth of July weekend. Opened up here, all but its Monday before, so JG could ask for it (#35).
  await db.query("delete from assignments where day between '2027-07-02' and '2027-07-08'")
  const jg = await signIn('JG'); await month(jg, 'June 2027'); assert.match(await day(jg, 'Jun 28').getAttribute('aria-label'), /on call MW/)
  await month(jg, 'July 2027'); await day(jg, 'Jul 3').click()
  await see(jg, 'A call request here covers Fri Jul 2 – Mon Jul 5, Thu Jul 8. MW already has Mon Jun 28 and keeps it.')
})

test('the calendar opens on the current month, before and after the 15th (#25)', async () => {
  for (const [today, name] of [['2026-12-16', 'December 2026'], ['2027-03-01', 'March 2027'], ['2027-03-15', 'March 2027'], ['2027-03-16', 'March 2027'], ['2027-12-31', 'December 2027']]) {
    await itIs(today); await pages.JG?.context().close()
    const jg = await signIn('JG'); assert.equal(await jg.innerText('h1'), name, `on ${today}`)
    assert.equal(await jg.locator('.day.today:not(.out)').count(), 1, "today's box is on it")
  }
})

test('the calendar stays on the month you moved to while you use other pages, until a refresh or a new sign-in (#25)', async () => {
  const pc = await signIn('PC'); await month(pc, 'April 2027')
  for (const name of ['Approvals', 'Counts']) { await tab(pc, name); await tab(pc, 'Calendar'); assert.equal(await pc.innerText('h1'), 'April 2027') }
  await refresh(pc); assert.equal(await pc.innerText('h1'), 'December 2026')
  await month(pc, 'April 2027'); await button(pc, 'Sign out').click()
  await enterPassword(pc, 'JG'); await pc.waitForSelector('.topbar'); assert.equal(await pc.innerText('h1'), 'December 2026')
})

test("after a swap, the old person's call tag is gone from that day and stays on the days they kept (#26)", async () => {
  const jg = await signIn('JG'); await month(jg, 'March 2027'); await day(jg, 'Mar 6').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  await approveAll(await signIn('PC')); await refresh(jg); await month(jg, 'March 2027')
  assert.match(await day(jg, 'Mar 6').innerText(), /JG call/)
  await day(jg, 'Mar 6').click(); await jg.selectOption('.swap-box select', { label: 'TC' }); await button(jg, 'Ask TC to take it').click(); await see(jg, 'Asked TC to take Sat Mar 6.')
  assert.match(await day(jg, 'Mar 6').innerText(), /JG call/, 'still there while TC has not answered')
  const tc = await signIn('TC'); await openOffer(tc); await answerOffer(tc, 'Confirm swap')

  const sc = await signIn('SC'); const pd = await signIn('PD'); await refresh(jg)
  for (const page of [sc, pd, jg]) {
    await month(page, 'March 2027')
    assert.match(await day(page, 'Mar 6').getAttribute('aria-label'), /on call TC/); assert.doesNotMatch(await day(page, 'Mar 6').innerText(), /JG/)
    for (const d of ['Mar 1', 'Mar 5', 'Mar 7', 'Mar 11']) { assert.match(await day(page, d).getAttribute('aria-label'), /on call JG/); assert.match(await day(page, d).innerText(), /JG call/, d) }
  }
  // The pop-up agrees with the calendar, and the request itself stays on record.
  await day(sc, 'Mar 6').click(); await see(sc, 'Saturday, Mar 6'); assert.doesNotMatch(await sc.innerText('.day-popup'), /JG call/)
  await button(sc, 'Close').click(); await day(sc, 'Mar 5').click(); await see(sc, 'Friday, Mar 5'); assert.match(await sc.innerText('.day-popup'), /Requests:\s*JG call/)
  await day(pd, 'Mar 6').click(); await see(pd, 'Approved by PC')
  await day(jg, 'Mar 6').click(); await see(jg, 'TC has Sat Mar 6 now.')
  await tab(jg, 'My requests'); await see(jg, 'Mon Mar 1, Fri Mar 5 – Sun Mar 7, Thu Mar 11'); await see(jg, 'TC confirmed your swap. Now TC has Sat Mar 6')
})

test('a weekend day shows what each kind of request covers, and those are the days it saves (#37)', async () => {
  // The holiday weekends here are signed up for. Opened up, all but the Mondays someone keeps, so they can be asked for (#35).
  await db.query(`delete from assignments where day between '2027-06-18' and '2027-06-24' or day between '2027-09-03' and '2027-09-09'
    or day between '2027-11-22' and '2027-12-02'`)
  const jg = await signIn('JG'); const pc = await signIn('PC')
  const saved = async (who, type, date) => dayList((await db.query(
    'select days::text[] as days from requests r join people p on p.id = r.person_id where p.initials = $1 and r.type = $2 and $3 = any (r.days)', [who, type, date])).rows[0].days)
  for (const [name, fri, days, call, noCall] of [
    ['March 2027', '2027-03-05', ['Mar 5', 'Mar 6', 'Mar 7'], 'Mon Mar 1, Fri Mar 5 – Sun Mar 7, Thu Mar 11', 'Fri Mar 5 – Sun Mar 7'],
    ['June 2027', '2027-06-18', ['Jun 18', 'Jun 19', 'Jun 20'], 'Fri Jun 18 – Sun Jun 20, Thu Jun 24', 'Fri Jun 18 – Sun Jun 20'], // Friday holiday; PD has the Monday
    ['September 2027', '2027-09-03', ['Sep 3', 'Sep 4', 'Sep 5', 'Sep 6'], 'Fri Sep 3 – Mon Sep 6, Thu Sep 9', 'Fri Sep 3 – Mon Sep 6'], // Monday holiday; TC has the Monday before
    ['November 2027', '2027-11-26', ['Nov 25', 'Nov 26', 'Nov 27', 'Nov 28'], 'Mon Nov 22, Thu Nov 25 – Sun Nov 28, Thu Dec 2', 'Thu Nov 25 – Sun Nov 28'], // Thanksgiving
  ]) {
    await month(jg, name); await month(pc, name)
    for (const d of days) {
      await day(jg, d).click(); await see(jg, `, ${d}`)
      await see(jg, `A call request here covers ${call}.`); await see(jg, `A no-call request covers ${noCall}.`)
      await button(jg, 'Close').click()
    }
    await day(jg, days[0]).click(); await button(jg, 'Request no call').click(); await see(jg, 'No-call request sent'); assert.equal(await saved('JG', 'no_call', fri), noCall)
    await day(pc, days[0]).click(); await button(pc, 'Request call').click(); await see(pc, 'Call request sent'); assert.equal(await saved('PC', 'call', fri), call)
  }
  await month(jg, 'March 2027'); await day(jg, 'Mar 9').click(); await see(jg, 'Tuesday, Mar 9'); assert.equal(await jg.locator('.day-popup').getByText('request covers').count(), 0, 'a plain weekday needs neither line')
})

test('two requests for the same day are two decisions, each with its rule notes and who asked first (#48, #44)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027')
  await day(jg, 'Apr 20').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const sc = await signIn('SC'); await month(sc, 'April 2027'); await day(sc, 'Apr 21').click(); await button(sc, 'Request call').click(); await see(sc, 'Call request sent')
  await button(sc, 'Done').click(); await day(sc, 'Apr 20').click(); await button(sc, 'Request call').click(); await see(sc, 'Call request sent')
  const pc = await signIn('PC'); await month(pc, 'April 2027')
  await pill(pc, 'Apr 21', 'SC call').click(); await deciding(pc).getByText('Fits the rules.').waitFor()
  await button(pc, 'Close').click()

  await pill(pc, 'Apr 20', 'JG call').click(); await see(pc, 'JG · call')
  await deciding(pc).getByText('came in first').waitFor()
  await deciding(pc).getByText(/^SC also asked for call Tue Apr 20, sent .+\. JG's request came before SC's\.$/).waitFor()
  await deciding(pc).getByText('Others asked too: SC also asked for Tue Apr 20.').waitFor()
  await button(deciding(pc), 'Approve').click(); await see(pc, 'Approved. JG is on call Tue Apr 20.')
  assert.match(await day(pc, 'Apr 20').getAttribute('aria-label'), /on call JG/)
  await day(pc, 'Apr 20').locator('.chip.approved.call', { hasText: 'JG call' }).waitFor()

  await pill(pc, 'Apr 20', 'SC call').click(); await see(pc, 'SC · call')
  await deciding(pc).getByText('One person per day: Tue Apr 20 is already held by JG.').waitFor()
  assert.ok(await button(deciding(pc), 'Approve').isDisabled(), 'a block keeps Approve off')
  await button(deciding(pc), 'Deny').click(); await see(pc, "Denied. SC's call request is off the calendar.")
  assert.equal(await day(pc, 'Apr 20').locator('.chip', { hasText: 'SC call' }).count(), 0, 'gone from the calendar')
})

test('a call request on the Monday before or the Thursday after asks for the whole weekend', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027')
  await day(jg, 'Apr 29').click()
  await see(jg, 'A call request here covers Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29.'); await see(jg, 'A no-call request covers Thu Apr 29.')
  await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  for (const d of ['Apr 19', 'Apr 23', 'Apr 24', 'Apr 25', 'Apr 29']) assert.match(await day(jg, d).innerText(), /JG call/, d)
  // A Monday whose weekend someone else already has is just that day.
  await confirmDays({ '2027-05-07': 'SC', '2027-05-08': 'SC', '2027-05-09': 'SC' })
  await refresh(jg); await month(jg, 'May 2027'); await day(jg, 'May 3').click()
  await see(jg, 'SC has the weekend of Fri May 7, so a call request here is just Mon May 3.')
})

test("what's past is past: a past day says so, offers no swap, and building the month won't switch it (#41)", async () => {
  await confirmDays({ '2027-05-04': 'JG', '2027-05-11': 'JG' })
  await itIs('2027-05-10')
  const jg = await signIn('JG'); await month(jg, 'May 2027'); await day(jg, 'May 4').click()
  await see(jg, 'This day has passed, so nothing on it can change.'); assert.equal(await jg.locator('.swap-box').count(), 0)
  await button(jg, 'Close').click(); await day(jg, 'May 11').click(); await jg.locator('.swap-box').waitFor()
  const pc = await signIn('PC'); await build(pc, 'May 2027')
  await cell(pc, '2027-05-04').locator('.dn').click(); await see(pc, "This day has passed, so the person on it can't change.")
  assert.equal(await pc.locator('.day-popup .pick').count(), 0); await button(pc, 'Close').click()
  await put(pc, '2027-05-05', 'SC') // an empty past day can be filled in
  assert.match(await cell(pc, '2027-05-05').getAttribute('aria-label'), /on call SC in your draft/)
})

test('asking for vacation says when you already have a request on those days (#48)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 14').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  await button(jg, 'Done').click(); await pickVacation(jg, '2027-04-12', '2027-04-14')
  await see(jg, 'You already have another request that includes Wed Apr 14. Delete or withdraw that one first')
  assert.deepEqual(await marked(jg, 'pick'), ['2027-04-12', '2027-04-13'])
})

// ---------- Vacation on the calendar (#40) ----------
const marked = (page, kind) => page.locator(`.day.vac-${kind}`).evaluateAll((list) => list.map((d) => d.dataset.day))
const APR = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `2027-04-${String(a + i).padStart(2, '0')}`)

test('vacation: each day clicked once, the weekends it blocks shown as you go, and sent as one request (#40)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await cell(jg, '2027-04-12').click(); await jg.getByLabel('Note (optional)').fill('Beach')
  const at = await cell(jg, '2027-04-12').boundingBox(); await button(jg, 'Request vacation').click(); await button(vacCard(jg), 'Send 1 day').waitFor()
  assert.deepEqual(await marked(jg, 'pick'), ['2027-04-12']); assert.deepEqual(await marked(jg, 'block'), APR(9, 11)); assert.equal(await vacCard(jg).getByLabel('Note (optional)').inputValue(), 'Beach', 'the note comes along')
  for (const d of APR(13, 16)) await cell(jg, d).click()
  await button(vacCard(jg), 'Send 5 days').waitFor(); assert.deepEqual(await marked(jg, 'pick'), APR(12, 16)); assert.deepEqual(await marked(jg, 'block'), [...APR(9, 11), ...APR(17, 18)])
  await see(jg, 'Also keeps you off call Fri Apr 9 – Sun Apr 11, Sat Apr 17 – Sun Apr 18.')
  assert.deepEqual(await cell(jg, '2027-04-12').boundingBox(), at, 'the calendar never moves between clicks')
  await cell(jg, '2027-04-14').click(); await cell(jg, '2027-04-16').click() // clicking again takes a day out
  await vacCard(jg).getByText('Mon Apr 12 – Tue Apr 13, Thu Apr 15', { exact: true }).waitFor(); await see(jg, 'Also keeps you off call Fri Apr 9 – Sun Apr 11.')
  assert.equal(await cell(jg, '2027-04-14').getAttribute('aria-pressed'), 'false'); await button(vacCard(jg), 'Send 3 days').click()
  await see(jg, 'Vacation request sent for Mon Apr 12 – Tue Apr 13, Thu Apr 15.'); assert.match(await cell(jg, '2027-04-13').innerText(), /JG vacation/); assert.doesNotMatch(await cell(jg, '2027-04-14').innerText(), /vacation/)
  await cell(jg, '2027-04-13').click(); await see(jg, 'Your request'); assert.equal(await vacCard(jg).count(), 0, 'once sent, clicking a day just opens it')
  await button(jg, 'Delete request').click(); await button(jg, 'Delete all 3 days').click(); await see(jg, 'Request deleted.'); assert.doesNotMatch(await cell(jg, '2027-04-13').innerText(), /vacation/)
})

test('vacation: one day is one click, months and backing out, after the 15th (#40)', async () => {
  await itIs('2027-03-20') // April's call requests have closed
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await cell(jg, '2027-04-14').click()
  await see(jg, 'Requests for this month closed'); assert.equal(await button(jg, 'Request call').count(), 0)
  await button(jg, 'Request vacation').click(); await vacCard(jg).waitFor(); await jg.keyboard.press('Escape'); assert.equal(await vacCard(jg).count(), 0, 'Esc backs out'); assert.deepEqual(await marked(jg, 'pick'), [])
  await startVacation(jg, '2027-04-14'); await button(jg, 'Cancel').click(); assert.equal(await vacCard(jg).count(), 0)
  await askVacation(jg, '2027-04-14', '2027-04-14'); await askVacation(jg, '2027-04-28', '2027-05-04')
  await startVacation(jg, '2027-04-20'); await cell(jg, '2027-04-20').click(); await see(jg, 'Click each day you want off.'); assert.equal(await sendVacation(jg).count(), 0, 'nothing picked, nothing to send')
  const { rows } = await db.query('select days::text[] as days from requests order by days')
  assert.deepEqual(rows.map((r) => [r.days[0], r.days.at(-1), r.days.length]), [['2027-04-14', '2027-04-14', 1], ['2027-04-28', '2027-05-04', 7]])
})

test('adding days to a vacation sends only the new ones, and My requests has the list but no form (#40)', async () => {
  const jg = await signIn('JG'); await askVacation(jg, '2027-04-12', '2027-04-14')
  await startVacation(jg, '2027-04-13', 'Add vacation days'); assert.deepEqual(await marked(jg, 'pick'), []); await see(jg, 'Click each day you want off.')
  await cell(jg, '2027-04-14').click(); await see(jg, 'You already have a vacation request for Wed Apr 14.'); await cell(jg, '2027-04-15').click(); await cell(jg, '2027-04-16').click()
  assert.equal(await jg.getByText('You already have a vacation request').count(), 0, 'gone after the next click')
  await button(vacCard(jg), 'Send 2 days').click(); await see(jg, 'Vacation request sent for Thu Apr 15 – Fri Apr 16.'); await button(jg, 'Done').click()
  await tab(jg, 'My requests'); await see(jg, 'Mon Apr 12 – Wed Apr 14'); await see(jg, 'Thu Apr 15 – Fri Apr 16'); assert.equal(await jg.locator('input[type=date]').count(), 0)
})

test('vacation after a weekend on call: Monday alone has nothing to send, the whole week does, and the scheduler sees a note (#40)', async () => {
  await confirmDays({ '2027-04-16': 'JG', '2027-04-17': 'JG', '2027-04-18': 'JG' })
  const jg = await signIn('JG'); await startVacation(jg, '2027-04-19')
  await see(jg, "You're on call Sun Apr 18, so you're post-call and already off Mon Apr 19. There's nothing to send for that day alone."); assert.equal(await sendVacation(jg).count(), 0)
  for (const d of APR(20, 23)) await cell(jg, d).click()
  await see(jg, "You're on call Fri Apr 16 – Sun Apr 18, next to this vacation. You keep that call"); await see(jg, "You're post-call Mon Apr 19"); await button(vacCard(jg), 'Send 5 days').click(); await see(jg, 'Vacation request sent for')
  const pc = await signIn('PC'); await openFirst(pc); await see(pc, 'JG is on call Fri Apr 16 – Sun Apr 18, next to this vacation, and keeps that call.')
  await button(deciding(pc), 'Approve').click(); await see(pc, 'Approved. JG is on vacation Mon Apr 19 – Fri Apr 23.'); assert.match(await cell(pc, '2027-04-17').getAttribute('aria-label'), /on call JG/)
})

test('vacation on a day with approved call: withdraw the call, then ask; it waits until the call is released (#40)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 14').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  assert.equal(await button(jg, 'Request vacation').count(), 0); await see(jg, 'take this request back first')
  const pc = await signIn('PC'); await approveAll(pc)
  await refresh(jg); await month(jg, 'April 2027'); await day(jg, 'Apr 14').click(); await see(jg, 'ask to withdraw this call first'); await button(jg, 'Ask to withdraw').click(); await see(jg, 'Asked to withdraw.')
  await button(jg, 'Request vacation').click(); await see(jg, 'A scheduler has to release it before this can be approved.')
  await sendVacation(jg).click(); await see(jg, 'Vacation request sent for Wed Apr 14.')
  await refresh(pc); await month(pc, 'April 2027'); await pill(pc, 'Apr 14', 'JG vacation').click(); await see(pc, 'Release that call first'); assert.ok(await button(deciding(pc), 'Approve').isDisabled())
  await pill(pc, 'Apr 14', 'JG call').click(); await see(pc, 'JG · withdraw call'); await button(deciding(pc), 'Release days').click(); await see(pc, 'Released.')
  await pill(pc, 'Apr 14', 'JG vacation').click(); await button(deciding(pc), 'Approve').click(); await see(pc, 'Approved. JG is on vacation Wed Apr 14.')
  assert.match(await cell(pc, '2027-04-14').innerText(), /Open[\s\S]*JG vacation\s*\(approved\)/)
})

test('giving back one day, then another: two requests, decided separately, and the day opens (#40)', async () => {
  const jg = await signIn('JG'); await askVacation(jg, '2027-04-12', '2027-04-16'); const pc = await signIn('PC'); await approveAll(pc)
  await refresh(jg); await month(jg, 'April 2027'); await cell(jg, '2027-04-12').click(); await button(jg, 'Give back Mon Apr 12').click()
  await see(jg, 'The rest of your vacation stays.'); await see(jg, 'You could be put on call again Fri Apr 9 – Sun Apr 11 too.'); await jg.locator('.confirm .danger').click(); await see(jg, 'Asked to give back Mon Apr 12.')
  await button(jg, 'Done').click(); await cell(jg, '2027-04-14').click(); await button(jg, 'Give back Wed Apr 14').click(); await jg.locator('.confirm .danger').click(); await see(jg, 'Asked to give back Wed Apr 14.')
  assert.deepEqual(await jg.locator('.day .chip.pending').evaluateAll((l) => l.map((c) => c.closest('.day').dataset.day)), ['2027-04-12', '2027-04-14'], 'red only on the days given back')
  await refresh(pc); await month(pc, 'April 2027'); await pill(pc, 'Apr 12', 'JG vacation').click(); await see(pc, 'and the weekend it blocks: Fri Apr 9 – Sun Apr 11')
  await button(deciding(pc), 'Release days').click(); await see(pc, "Released. JG isn't off Fri Apr 9 – Mon Apr 12 any more."); await button(pc, 'Done').click()
  await pill(pc, 'Apr 14', 'JG vacation').click(); await button(deciding(pc), 'Keep as is').click(); await see(pc, 'Kept as is.')
  assert.doesNotMatch(await cell(pc, '2027-04-12').innerText(), /vacation/); assert.match(await cell(pc, '2027-04-14').innerText(), /JG vacation\s*\(approved\)/)
  await refresh(jg); await month(jg, 'April 2027'); await cell(jg, '2027-04-12').click(); await see(jg, 'A no-call request covers Mon Apr 12.')
  assert.ok(await button(jg, 'Request no call').isEnabled(), 'the day is free again'); assert.equal(await button(jg, 'Request vacation').count(), 1)
  await see(jg, "You can't request call here because it would include Fri Apr 16"); await button(jg, 'Close').click() // its weekend starts on a day still off
  await cell(jg, '2027-04-15').click(); await button(jg, 'Give back all 3 days').click(); await see(jg, 'Give back Tue Apr 13, Thu Apr 15 – Fri Apr 16?')
})

test('vacation with the keyboard alone (#40)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await cell(jg, '2027-04-13').focus(); await jg.keyboard.press('Enter')
  await button(jg, 'Request vacation').focus(); await jg.keyboard.press('Enter'); await vacCard(jg).waitFor()
  assert.equal(await jg.evaluate(() => document.activeElement.dataset.day), '2027-04-13', 'focus goes back to the day')
  await cell(jg, '2027-04-14').focus(); await jg.keyboard.press('Enter'); assert.deepEqual(await marked(jg, 'pick'), APR(13, 14))
  await sendVacation(jg).focus(); await jg.keyboard.press('Enter'); await see(jg, 'Vacation request sent for Tue Apr 13 – Wed Apr 14.')
  await jg.waitForFunction(() => document.activeElement.textContent === 'Done'); await jg.keyboard.press('Enter'); await vacCard(jg).waitFor({ state: 'detached' })
  assert.equal(await jg.evaluate(() => document.activeElement.dataset.day), '2027-04-13')
})

// ---------- Vacation as a pill (#73) ----------
// The pills on a day, by who and what, as they show on this screen: "JG vacation", or "JG vac" on a phone.
const pills = (page, iso, which) => cell(page, iso).locator(`${which} .what`).evaluateAll((l) => l.map((w) => w.parentElement.innerText.replace(/\s+/g, ' ').trim()))
const away = (page, iso) => pills(page, iso, '.vac .chip.approved.vacation') // on vacation, approved
const asked = (page, iso) => pills(page, iso, '.chip.pending')
const notSent = (page) => page.locator('.day').evaluateAll((l) => l.filter((d) => d.innerText.includes('not sent')).map((d) => d.dataset.day))

test('a day picked for vacation shows the red pill with "not sent" at once; clicking again, Cancel and Esc take it away, and Send leaves only the pill (#73)', async () => {
  const jg = await signIn('JG'); await startVacation(jg, '2027-04-12'); await cell(jg, '2027-04-13').click(); await cell(jg, '2027-04-14').click()
  assert.deepEqual(await notSent(jg), APR(12, 14)); for (const d of APR(12, 14)) assert.deepEqual(await asked(jg, d), ['JG vacation'])
  assert.doesNotMatch(await cell(jg, '2027-04-12').innerText(), /Off/); assert.match(await cell(jg, '2027-04-11').innerText(), /Blocked/)
  const tag = cell(jg, '2027-04-13').locator('.chip.pending'); assert.equal(await tag.evaluate((t) => getComputedStyle(t).borderTopColor), 'rgb(180, 35, 24)', 'red, as a waiting request')
  assert.match(await tag.innerText(), /\(pending\)/); assert.match(await cell(jg, '2027-04-13').getAttribute('aria-label'), /your vacation, not sent/)
  await tag.click(); assert.deepEqual(await notSent(jg), ['2027-04-12', '2027-04-14'], 'clicking the pill is clicking the day again'); assert.deepEqual(await asked(jg, '2027-04-13'), [])
  for (const leave of [() => jg.keyboard.press('Escape'), () => button(jg, 'Cancel').click()]) {
    await leave(); await vacCard(jg).waitFor({ state: 'detached' }); assert.deepEqual(await notSent(jg), []); assert.equal(await jg.locator('.day .chip').count(), 0)
    await startVacation(jg, '2027-04-12'); await cell(jg, '2027-04-13').click(); assert.deepEqual(await notSent(jg), APR(12, 13))
  }
  assert.equal((await db.query('select 1 from requests')).rows.length, 0, 'nothing reaches the schedulers until Send')
  // Watch the calendar while it's sent: a day never has two pills, not even for a moment.
  await jg.evaluate(() => { window.most = 0; new MutationObserver(() => { window.most = Math.max(window.most, ...[...document.querySelectorAll('.day')].map((d) => d.querySelectorAll('.chip').length)) }).observe(document.querySelector('.cal'), { childList: true, subtree: true }) })
  await sendVacation(jg).click(); await see(jg, 'Vacation request sent for Mon Apr 12 – Tue Apr 13.')
  assert.deepEqual(await notSent(jg), []); for (const d of APR(12, 13)) assert.deepEqual(await asked(jg, d), ['JG vacation']); assert.equal(await jg.evaluate(() => window.most), 1)
})

test('approved vacation is a blue pill for each person, under who is on call, in the key, and while building; clicking it opens the day (#73)', async () => {
  await onVacation('TC', ['2027-02-23'], 'MW'); await onVacation('MW', ['2027-02-23'], 'PD'); await confirmDays({ '2027-02-23': 'SC' })
  const pc = await signIn('PC'); await month(pc, 'February 2027')
  const check = async () => {
    assert.equal(await cell(pc, '2027-02-23').locator('.who').innerText(), 'SC'); assert.deepEqual(await away(pc, '2027-02-23'), ['MW vacation', 'TC vacation']); await fits(pc)
    const tag = cell(pc, '2027-02-23').locator('.vac .chip').first()
    assert.equal(await tag.evaluate((t) => getComputedStyle(t).borderTopColor), 'rgb(31, 78, 140)', 'blue'); assert.equal(await tag.locator('svg').count(), 1); assert.match(await tag.innerText(), /\(approved\)/)
  }
  await check(); assert.match(await pc.innerText('.key'), /On vacation/); assert.match(await cell(pc, '2027-02-23').getAttribute('aria-label'), /on call SC, on vacation MW and TC/)
  await cell(pc, '2027-02-23').locator('.vac .chip').first().click(); await see(pc, 'Tuesday, Feb 23'); assert.equal(await deciding(pc).count(), 0, 'just the day'); await button(pc, 'Close').click()
  await build(pc, 'February 2027'); await check()
})

test('vacation pills fit a 390 and a 360 px screen: picked, sent and approved, two people on one day with someone on call, and while building (#73) (phone)', async () => {
  await onVacation('TC', ['2027-02-23'], 'MW'); await onVacation('MW', ['2027-02-23'], 'PD'); await confirmDays({ '2027-02-23': 'SC' })
  for (const [width, days] of [[PHONE, ['2027-02-23', '2027-02-24']], [SMALL, ['2027-02-09', '2027-02-10']]]) {
    const jg = await signIn('JG', width); await startVacation(jg, days[0]); await tap(cell(jg, days[1]).locator('.dn')); await vacCard(jg).getByText('Send 2 days').waitFor()
    assert.deepEqual(await notSent(jg), days); assert.deepEqual(await asked(jg, days[0]), ['JG vac']); await fits(jg, `picked at ${width}`)
    await tap(sendVacation(jg)); await see(jg, 'Vacation request sent for'); assert.deepEqual(await notSent(jg), []); assert.deepEqual(await asked(jg, days[0]), ['JG vac']); await fits(jg, `sent at ${width}`)
    await approveAll(await signIn('PD')); await refresh(jg); await month(jg, 'February 2027')
    assert.ok((await away(jg, days[0])).includes('JG vac')); assert.deepEqual(await asked(jg, days[0]), []); await fits(jg, `approved at ${width}`); assert.match(await jg.innerText('.key'), /On vacation/)
    const pc = await signIn('PC', width); await build(pc, 'February 2027'); assert.deepEqual(await away(pc, '2027-02-23'), ['JG vac', 'MW vac', 'TC vac']); assert.match(await cell(pc, '2027-02-23').innerText(), /SC/); await fits(pc, `building at ${width}`)
  }
})

test('vacation from a phone, across months: the card stays on screen, every day can be reached, nothing scrolls sideways (#40) (phone)', async () => {
  const jg = await signIn('JG', PHONE); await startVacation(jg, '2027-04-28')
  assert.deepEqual(await marked(jg, 'pick'), ['2027-04-28']); await tap(cell(jg, '2027-04-30').locator('.dn'))
  const onScreen = async () => { const b = await vacCard(jg).boundingBox(); const h = await jg.evaluate(() => window.innerHeight); assert.ok(Math.abs(b.y + b.height - h) < 2 && b.height < h * 0.61, `the card is at the bottom: ${JSON.stringify(b)} of ${h}`) }
  await onScreen(); assert.equal(await sideways(jg), 0); await button(vacCard(jg), 'Send 2 days').waitFor()
  mkdirSync(TOUR, { recursive: true }); await jg.screenshot({ path: `${TOUR}vacation 1 picking.png`, animations: 'disabled' })
  await tap(jg.locator('[aria-label="Next month"]')); await tap(cell(jg, '2027-05-04').locator('.dn')); await vacCard(jg).getByText('Wed Apr 28, Fri Apr 30, Tue May 4', { exact: true }).waitFor(); await onScreen(); assert.equal(await sideways(jg), 0)
  await jg.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); const last = await cell(jg, '2027-05-31').boundingBox(); assert.ok(last.y + last.height <= (await vacCard(jg).boundingBox()).y, 'the last week scrolls clear of the card')
  await jg.screenshot({ path: `${TOUR}vacation 2 before sending.png`, animations: 'disabled' })
  await tap(sendVacation(jg)); await see(jg, 'Vacation request sent for Wed Apr 28, Fri Apr 30, Tue May 4.'); await tap(button(jg, 'Done'))
  assert.match(await cell(jg, '2027-05-04').innerText(), /JG/); assert.doesNotMatch(await cell(jg, '2027-05-03').innerText(), /JG/)
})

// ---------- A scheduler takes back an approved vacation (#54) ----------
const takeLink = (page, who, what = 'Take') => page.locator('.day-popup').getByRole('button', { name: `${what} back days of ${who}'s vacation` })
const tick = (page, label) => page.locator('.day-popup .day-choices').getByLabel(label)
// Exactly these days are outlined, waiting a moment for the calendar to catch up with a click.
async function outlined(page, expected) {
  const now = () => page.locator('.day.preview').evaluateAll((l) => l.map((d) => d.dataset.day))
  for (let i = 0; i < 40 && (await now()).join() !== expected.join(); i++) await page.waitForTimeout(50)
  assert.deepEqual(await now(), expected)
}
const outbox = async () => (await db.query("select body->>'to' as to, body->>'subject' as subject, body->>'text' as text, body->>'link' as link from net.sent order by id")).rows
// An approved vacation, straight in through the same steps as the website.
async function onVacation(who, days, by) {
  const ids = Object.fromEntries((await db.query('select initials, auth_user_id from people')).rows.map((p) => [p.initials, p.auth_user_id]))
  await db.exec('begin') // callAs works inside one
  const id = await callAs(db, ids[who], 'submit_request', { p_type: 'vacation', p_days: days }); await callAs(db, ids[by], 'decide_request', { p_id: id, p_approve: true })
  await db.exec('commit')
}
const tour = async (page, name) => { mkdirSync(TOUR, { recursive: true }); await page.screenshot({ path: `${TOUR}${name}.png`, animations: 'disabled' }) }

test('PC takes back two days: ticked in the pop-up, outlined, the weekend named first; then they come off, and JG is told (#54)', async () => {
  await onVacation('JG', APR(12, 16), 'MW')
  const pc = await signIn('PC'); await month(pc, 'April 2027'); await cell(pc, '2027-04-14').click(); await see(pc, 'Approved by MW'); await takeLink(pc, 'JG').click()
  assert.ok(await tick(pc, 'Wed Apr 14').isChecked(), 'the day clicked is ticked'); await outlined(pc, ['2027-04-14']); await see(pc, 'No weekend opens. The rest of the vacation stays.')
  assert.equal(await button(pc, 'Request call').count(), 0, 'your own buttons stay out of the way')
  await tick(pc, 'Fri Apr 16').click(); await outlined(pc, ['2027-04-14', '2027-04-16']); await see(pc, 'and Sat Apr 17 – Sun Apr 18, which the vacation blocks now.')
  await tick(pc, 'All 5 days').click(); await outlined(pc, APR(12, 16)); await tick(pc, 'All 5 days').click(); await see(pc, 'Tick at least one day.'); assert.ok(await pc.locator('.day-popup .btn.danger').isDisabled())
  await tick(pc, 'Wed Apr 14').click(); await tick(pc, 'Fri Apr 16').click(); await pc.getByLabel('Note to JG (optional)').fill('Short that week'); await tour(pc, 'take back 1 ticking days')
  await button(pc, 'Take back 2 days').click(); await see(pc, "Took back Wed Apr 14, Fri Apr 16 from JG's vacation. Emailed JG, MW.")
  await outlined(pc, []); for (const d of ['2027-04-14', '2027-04-16']) assert.doesNotMatch(await cell(pc, d).innerText(), /vacation/)
  assert.match(await cell(pc, '2027-04-13').innerText(), /JG vacation\s*\(approved\)/); assert.match(await cell(pc, '2027-04-14').innerText(), /Open/, 'nobody is put on call')
  await see(pc, 'Taken back by PC'); await tour(pc, 'take back 2 done')

  const mail = (await outbox()).find((m) => m.to === 'jg@test' && /took back/.test(m.subject)); assert.match(mail.text, /Wed Apr 14, Fri Apr 16\. The rest of your vacation stays as it is\./)
  const jg = await openApp('JG', 1360, mail.link); await enterPassword(jg, 'JG'); await see(jg, 'PC took back Wed Apr 14, Fri Apr 16 from your vacation on'); await see(jg, '“Short that week”')
  await button(jg, 'Close').click(); await tab(jg, 'My requests'); await see(jg, 'Taken back by PC'); await see(jg, '“Short that week”'); await tour(jg, 'take back 3 my requests')
  await month(jg, 'April 2027'); await cell(jg, '2027-04-14').click(); assert.ok(await button(jg, 'Request no call').isEnabled(), 'the day is free again'); assert.equal(await takeLink(jg, 'JG').count(), 0)
})

test('putting a day back, and PD having the last word (#54)', async () => {
  await onVacation('JG', APR(12, 16), 'PD')
  const pc = await signIn('PC'); await month(pc, 'April 2027'); await cell(pc, '2027-04-16').click(); await takeLink(pc, 'JG').click(); await button(pc, 'Take back Fri Apr 16').click(); await see(pc, 'Emailed JG, PD.')
  await takeLink(pc, 'JG', 'Put').click(); await see(pc, 'JG will be off Fri Apr 16 again, and off call Sat Apr 17 – Sun Apr 18.'); await button(pc, 'Put back Fri Apr 16').click(); await see(pc, 'JG is off then again. Emailed JG.')
  assert.match(await cell(pc, '2027-04-16').innerText(), /JG vacation\s*\(approved\)/)
  await takeLink(pc, 'JG').click(); await button(pc, 'Take back Fri Apr 16').click(); await see(pc, "Took back Fri Apr 16 from JG's vacation.")

  const pd = await signIn('PD'); await month(pd, 'April 2027'); await cell(pd, '2027-04-16').click(); await see(pd, 'Taken back by PC'); await takeLink(pd, 'JG', 'Put').click(); await button(pd, 'Put back Fri Apr 16').click(); await see(pd, 'Emailed JG, PC.')
  await refresh(pc); await month(pc, 'April 2027'); await cell(pc, '2027-04-16').click(); await see(pc, 'The chair put it back, so only the chair can take it.')
  await takeLink(pc, 'JG').click(); assert.ok(await tick(pc, 'Fri Apr 16').isDisabled()); assert.ok(await tick(pc, 'Thu Apr 15').isEnabled(), 'the other days are still open to PC'); await button(pc, 'Leave as is').click()
  await cell(pd, '2027-04-13').click(); await takeLink(pd, 'JG').click(); await button(pd, 'Take back Tue Apr 13').click(); await see(pd, 'Took back Tue Apr 13')
  await refresh(pc); await month(pc, 'April 2027'); await cell(pc, '2027-04-13').click(); await see(pc, "The chair's decision is final, so only the chair can put it back."); assert.equal(await takeLink(pc, 'JG', 'Put').count(), 0)
})

test("a day taken back can't be put back once they're on call then; your own vacation and past days have no button (#54)", async () => {
  await onVacation('JG', APR(12, 16), 'PD'); await onVacation('PC', APR(20, 21), 'PD'); await itIs('2027-04-14')
  const pc = await signIn('PC'); await cell(pc, '2027-04-13').click(); await see(pc, 'JG vacation'); assert.equal(await takeLink(pc, 'JG').count(), 0, 'Tuesday has passed'); await button(pc, 'Close').click()
  await cell(pc, '2027-04-15').click(); await takeLink(pc, 'JG').click(); assert.equal(await tick(pc, 'Tue Apr 13').count(), 0); await tick(pc, 'All 3 days').click(); await button(pc, 'Take back 3 days').click(); await see(pc, 'Took back Wed Apr 14 – Fri Apr 16')
  await confirmDays({ '2027-04-15': 'JG' }); await refresh(pc); await cell(pc, '2027-04-15').click(); await see(pc, "JG is on call then, so Thu Apr 15 can't be put back.")
  await button(pc, 'Close').click(); await cell(pc, '2027-04-20').click(); await see(pc, 'Give back'); assert.equal(await takeLink(pc, 'PC').count(), 0)
})

test('while building a month: a greyed-out name has a link to take the days back, at once, and the draft is kept (#54)', async () => {
  await onVacation('JG', ['2027-02-22', '2027-02-23', '2027-02-24', '2027-02-25', '2027-02-26'], 'MW'); await onVacation('TC', ['2027-02-22'], 'PD')
  const pc = await signIn('PC'); await build(pc, 'February 2027'); await put(pc, '2027-02-02', 'TC'); await cell(pc, '2027-02-26').locator('.dn').click()
  assert.ok(await pick(pc, 'JG').isDisabled()); await tour(pc, 'take back 4 building')
  await button(pc, "Take back Mon Feb 22, Fri Feb 26 from JG's vacation").click(); await outlined(pc, ['2027-02-22', '2027-02-26'])
  await see(pc, 'and Fri Feb 19 – Sun Feb 21, Sat Feb 27 – Sun Feb 28, which the vacation blocks now.'); await tour(pc, 'take back 5 building, days ticked')
  await button(pc, 'Leave as is').click(); await outlined(pc, ['2027-02-22', '2027-02-26', '2027-02-27', '2027-02-28', '2027-03-04']) // the package again
  await button(pc, "Take back Mon Feb 22, Fri Feb 26 from JG's vacation").click(); await button(pc, 'Take back 2 days').click(); await see(pc, "Took back Mon Feb 22, Fri Feb 26 from JG's vacation. Emailed JG, MW.")
  assert.ok(await pick(pc, 'JG').isEnabled()); assert.match(await cell(pc, '2027-02-02').innerText(), /TC/, 'the draft is kept'); assert.ok((await outbox()).some((m) => m.to === 'jg@test' && /took back/.test(m.subject)), 'told at once')
  await pick(pc, 'JG').click(); await see(pc, 'JG: Mon Feb 22, Fri Feb 26 – Sun Feb 28, Thu Mar 4.')
  // Everyone else sees the day off gone, though the month isn't saved.
  const sc = await signIn('SC'); await month(sc, 'February 2027'); assert.doesNotMatch(await cell(sc, '2027-02-26').innerText(), /vacation/); assert.match(await cell(sc, '2027-02-24').innerText(), /JG vacation\s*\(approved\)/)
})

test('while building: a weekend blocked by vacation links to the day next to it; none for no call or your own; and a day can be put back (#54)', async () => {
  await onVacation('JG', ['2027-02-08'], 'PD'); await onVacation('PC', ['2027-02-10'], 'PD'); await db.exec("delete from assignments where day between '2027-02-01' and '2027-03-04'")
  await db.query("insert into unavailable_days (person_id, day, reason) select id, '2027-02-10', 'no_call' from people where initials = 'TC'")
  const pc = await signIn('PC'); await build(pc, 'February 2027'); await cell(pc, '2027-02-06').locator('.dn').click()
  await button(pc, "Take back Mon Feb 8 from JG's vacation").click(); await button(pc, 'Take back Mon Feb 8').click(); await see(pc, 'Took back Mon Feb 8'); assert.ok(await pick(pc, 'JG').isEnabled())
  await button(pc, 'Close').click(); await cell(pc, '2027-02-10').locator('.dn').click(); assert.ok(await pick(pc, 'TC').isDisabled()); assert.ok(await pick(pc, 'PC').isDisabled())
  assert.equal(await pc.locator('.day-popup .pick-list .link-btn').count(), 0)
  await button(pc, 'Close').click(); await cell(pc, '2027-02-08').locator('.dn').click(); await see(pc, "JG's vacation on Mon Feb 8 was taken back by PC."); await button(pc, 'Put back…').click(); await button(pc, 'Put back Mon Feb 8').click()
  await see(pc, 'Put back Mon Feb 8. JG is off then again.'); assert.ok(await pick(pc, 'JG').isDisabled())
})

test('taking a day back with the keyboard alone (#54)', async () => {
  await onVacation('JG', APR(12, 16), 'MW'); const pc = await signIn('PC'); await month(pc, 'April 2027'); await cell(pc, '2027-04-14').focus(); await pc.keyboard.press('Enter')
  await takeLink(pc, 'JG').focus(); await pc.keyboard.press('Enter'); await pc.waitForFunction(() => document.activeElement.parentElement.textContent.includes('Wed Apr 14')) // on the ticked day
  await tick(pc, 'Mon Apr 12').focus(); await pc.keyboard.press('Space'); await outlined(pc, ['2027-04-12', '2027-04-14'])
  await button(pc, 'Take back 2 days').focus(); await pc.keyboard.press('Enter'); await see(pc, 'Took back Mon Apr 12, Wed Apr 14'); await pc.waitForFunction(() => document.activeElement.textContent === 'Done')
})

test('taking days back from a phone, on the calendar and while building (#54) (phone)', async () => {
  await onVacation('JG', APR(12, 16), 'MW'); await onVacation('JG', ['2027-02-24'], 'MW')
  const pc = await signIn('PC', PHONE); await month(pc, 'April 2027'); await tap(cell(pc, '2027-04-14').locator('.dn')); await tap(takeLink(pc, 'JG')); await tap(tick(pc, 'Fri Apr 16'))
  assert.equal(await sideways(pc), 0); await tour(pc, 'take back phone 1'); await tap(button(pc, 'Take back 2 days')); await see(pc, 'Took back Wed Apr 14, Fri Apr 16'); await tap(button(pc, 'Done'))
  await build(pc, 'February 2027'); await tap(cell(pc, '2027-02-24').locator('.dn')); await tap(button(pc, "Take back Wed Feb 24 from JG's vacation")); await tour(pc, 'take back phone 2 building')
  await tap(button(pc, 'Take back Wed Feb 24')); await see(pc, 'Took back Wed Feb 24'); assert.equal(await sideways(pc), 0); await tap(pick(pc, 'JG')); assert.match(await cell(pc, '2027-02-24').innerText(), /JG/)
})

// ---------- Deciding on the calendar (#44) ----------
const total = (page, who) => page.locator('.side .t tr', { hasText: who }).locator('td').last().innerText()

test('a red tag opens its request on the calendar: days outlined, sent time, rule notes, counts before and after; approving turns it green (#44)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 24').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const pc = await signIn('PC'); await month(pc, 'April 2027'); const before = Number(await total(pc, 'JG'))
  await pill(pc, 'Apr 24', 'JG call').click()
  await see(pc, 'JG · call'); await deciding(pc).getByText('Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29', { exact: true }).waitFor()
  await deciding(pc).getByText(/^Sent \w{3} \w{3} \d+, \d+:\d\d [AP]M$/).waitFor()
  await deciding(pc).getByText('Fits the rules.').waitFor()
  assert.equal(await pc.locator('.day.preview').count(), 5, "all the request's days are outlined")
  assert.match(await pc.innerText('.side tr.hl-row'), /^JG/, "JG's row stands out in the counts")
  assert.match(await deciding(pc).innerText(), new RegExp(`total\\s+${before} → ${before + 5}`))
  const [, weekendsAfter] = (await deciding(pc).innerText()).match(/weekends\s+\S+ → (\S+)/)
  const [, weekdaysAfter] = (await deciding(pc).innerText()).match(/weekdays\s+\S+ → (\S+)/)

  await deciding(pc).getByLabel('Note to JG (optional)').fill('Thanks')
  await button(deciding(pc), 'Approve').click(); await see(pc, 'Approved. JG is on call Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29.')
  await day(pc, 'Apr 24').locator('.chip.approved.call', { hasText: 'JG call' }).waitFor()
  assert.equal(await pc.locator('.day .chip.pending').count(), 0, 'no red left')
  assert.equal(await pc.locator('.day.preview').count(), 0, 'the outline goes once it is decided')
  assert.equal(await total(pc, 'JG'), String(before + 5), 'the counts panel matches what the request said')
  const cells = await pc.locator('.side .t tr', { hasText: 'JG' }).locator('td').allInnerTexts()
  assert.deepEqual([cells[0], cells[1]], [weekdaysAfter, weekendsAfter], 'weekdays and weekends too')
  assert.equal(await pc.locator('.day-popup').getByRole('button', { name: /^Next/ }).count(), 0, 'nothing else waiting')
  await button(pc, 'Done').click(); await pc.locator('.day-popup').waitFor({ state: 'detached' })
  await refresh(jg); await tab(jg, 'My requests'); await see(jg, 'Approved by PC'); await see(jg, 'Thanks')
})

test('no call turns purple, a denied request disappears, and Next opens the following request (#44)', async () => {
  const tc = await signIn('TC'); await month(tc, 'April 2027'); await day(tc, 'Apr 20').click(); await button(tc, 'Request no call').click(); await see(tc, 'No-call request sent')
  const sc = await signIn('SC'); await month(sc, 'April 2027'); await day(sc, 'Apr 21').click(); await button(sc, 'Request call').click(); await see(sc, 'Call request sent')
  const pc = await signIn('PC'); await month(pc, 'April 2027')
  await pill(pc, 'Apr 20', 'TC no call').click(); await see(pc, 'TC · no call')
  await button(deciding(pc), 'Approve').click(); await see(pc, 'Approved. TC is off call Tue Apr 20.')
  await day(pc, 'Apr 20').locator('.chip.approved.no_call', { hasText: 'TC no call' }).waitFor()
  await pc.locator('.day-popup').getByRole('button', { name: 'Next: SC call Wed Apr 21 →' }).click()
  await see(pc, 'SC · call'); assert.match(await pc.locator('.day.sel').getAttribute('aria-label'), /Apr 21/)
  await button(deciding(pc), 'Deny').click(); await see(pc, "Denied. SC's call request is off the calendar.")
  assert.equal(await day(pc, 'Apr 21').locator('.chip').count(), 0)
  await refresh(pc); await tab(pc, 'Approvals'); await see(pc, 'Nothing is waiting for you.')
})

test('a request to withdraw opens from its tag, and can be kept as is (#44)', async () => {
  const tc = await signIn('TC'); await month(tc, 'April 2027'); await day(tc, 'Apr 20').click(); await button(tc, 'Request no call').click(); await see(tc, 'No-call request sent')
  const pc = await signIn('PC'); await approveAll(pc)
  await refresh(tc); await tab(tc, 'My requests'); await button(tc, 'Ask to withdraw').click(); await see(tc, 'Waiting for a scheduler to decide')
  await refresh(pc); await month(pc, 'April 2027'); await pill(pc, 'Apr 20', 'TC no call').click()
  await see(pc, 'TC · withdraw no call'); await see(pc, 'Releasing them opens Tue Apr 20.')
  await button(deciding(pc), 'Keep as is').click(); await see(pc, 'Kept as is. TC still has Tue Apr 20.')
  await day(pc, 'Apr 20').locator('.chip.approved.no_call').waitFor()
})

test('PD opens a green tag to overrule it; PC and call takers clicking a tag just get the day (#44)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 20').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const sc = await signIn('SC'); await month(sc, 'April 2027'); await day(sc, 'Apr 21').click(); await button(sc, 'Request call').click(); await see(sc, 'Call request sent')
  await approveAll(await signIn('PC')) // approves both

  const pd = await signIn('PD'); await month(pd, 'April 2027'); await pill(pd, 'Apr 20', 'JG call').click()
  await see(pd, 'Opens up Tue Apr 20. Nobody will be on call then.'); assert.equal(await pd.locator('.day.preview').count(), 1)
  await button(pd, 'Leave as is').click(); assert.match(await day(pd, 'Apr 20').getAttribute('aria-label'), /on call JG/)

  const pc = pages.PC; await refresh(pc); await month(pc, 'April 2027')
  assert.equal(await pill(pc, 'Apr 20', 'JG call').count(), 0, "PC can't overrule, so the tag doesn't open anything")
  await day(pc, 'Apr 20').locator('.chip').click(); await see(pc, 'Tuesday, Apr 20'); assert.equal(await pc.locator('.decide').count(), 0)

  const tc = await signIn('TC'); await month(tc, 'April 2027'); await tc.locator('.day .chip').first().waitFor()
  assert.equal(await tc.locator('.chip.opens').count(), 0, 'a call taker has no tags that open requests')
})

test('the Approvals page lists waiting requests with when they were sent; each opens on the calendar, in its own month, and so does a link (#44)', async () => {
  const jg = await signIn('JG'); await month(jg, 'May 2027'); await day(jg, 'May 4').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const id = (await db.query("select r.id from requests r join people p on p.id = r.person_id where p.initials = 'JG'")).rows[0].id
  const pc = await signIn('PC'); await tab(pc, 'Approvals'); await see(pc, '1 request to decide')
  assert.match(await pc.innerText('.card:has(.req-line)'), /JG call · Tue May 4\s*Sent \w{3} \w{3} \d+, /)
  await shows(pc).click(); await deciding(pc).waitFor() // the calendar shows today's month for a moment before it moves
  assert.equal(await pc.innerText('h1'), 'May 2027'); await see(pc, 'JG · call')
  assert.match(await pc.locator('.day.sel').getAttribute('aria-label'), /May 4/)

  await button(pc, 'Close').click(); await month(pc, 'January 2027'); await see(pc, 'January 2027')
  await month(pc, 'May 2027'); assert.match(await pc.innerText('.todo'), /JG call · Tue May 4/)
  await pc.locator('.todo').getByRole('button', { name: /^Show .+ on the calendar$/ }).click(); await see(pc, 'JG · call')

  const pd = await openApp('PD', 1360, `/#request=${id}`); await enterPassword(pd, 'PD')
  await deciding(pd).waitFor(); assert.equal(await pd.innerText('h1'), 'May 2027'); await see(pd, 'JG · call')
  assert.equal(await pd.evaluate(() => window.location.hash), '', 'the link is used once')
})

test('deciding with the keyboard alone (#44)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 20').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const pc = await signIn('PC'); await month(pc, 'April 2027')
  const focused = () => pc.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.textContent)
  await day(pc, 'Apr 20').focus(); await pc.keyboard.press('Enter'); await see(pc, 'Tuesday, Apr 20')
  for (let i = 0; i < 4 && (await focused()) !== 'Open JG call request'; i++) await pc.keyboard.press('Tab')
  assert.equal(await focused(), 'Open JG call request')
  await pc.keyboard.press('Enter'); await deciding(pc).getByText('Fits the rules.').waitFor()
  for (let i = 0; i < 4 && (await focused()) !== 'Approve'; i++) await pc.keyboard.press('Tab')
  assert.equal(await focused(), 'Approve')
  await pc.keyboard.press('Enter'); await see(pc, 'Approved. JG is on call Tue Apr 20.')
  await pc.waitForFunction(() => document.activeElement.textContent === 'Done') // focus lands on Done, just after the message shows
  await pc.keyboard.press('Enter'); await pc.locator('.day-popup').waitFor({ state: 'detached' })
})

test('deciding on a phone-sized screen (#44) (phone)', async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 24').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const pc = await signIn('PC', PHONE); await month(pc, 'April 2027')
  await tap(pill(pc, 'Apr 24', 'JG call')); await deciding(pc).getByText('Fits the rules.').waitFor()
  const sheet = await pc.locator('.day-popup').boundingBox(); assert.ok(sheet.width >= PHONE - 1, 'a sheet across the bottom')
  await tap(button(deciding(pc), 'Approve')); await see(pc, 'Approved. JG is on call')
  assert.equal(await sideways(pc), 0, 'no sideways scrolling')
})

// ---------- Looking back at 2026 (#66) ----------
const countsRow = (page, who) => page.locator('.side .t tr', { hasText: who }).locator('td').allInnerTexts()
test('the counts are for the whole year of the month on screen, and the Counts page opens on that year (#66) (phone)', async () => {
  const pc = await signIn('PC', PHONE)
  const shown = async () => [await pc.innerText('.side h2'), await countsRow(pc, 'TC')]
  const all2026 = ['28', '11', '3', '63']
  await month(pc, 'December 2026'); assert.deepEqual(await shown(), ['2026 counts', all2026])
  assert.match(await day(pc, 'Dec 25').innerText(), /Holiday[\s\S]*PD/); assert.match(await day(pc, 'Dec 31').getAttribute('aria-label'), /on call PD/)
  await tab(pc, 'Counts'); await see(pc, 'Call counts by day of week — 2026')
  await month(pc, 'June 2026'); assert.deepEqual(await shown(), ['2026 counts', all2026], 'June shows the whole year too')
  assert.equal(await pc.locator('.day:not(.out) .open-slot').count(), 0, 'every day has someone'); await tour(pc, '2026 1 June')
  await month(pc, 'January 2027'); const [title, tc] = await shown(); assert.equal(title, '2027 counts'); assert.equal(tc[3], '12')
  await tab(pc, 'Counts'); await see(pc, 'Call counts by day of week — 2027')
  await pc.getByLabel('Year').selectOption('2026'); await see(pc, 'Call counts by day of week — 2026'); await tour(pc, '2026 2 Counts page')
})
test('a 2026 month has no Build button, and building January 2027 stops there (#66)', async () => {
  const pc = await signIn('PC'); await month(pc, 'December 2026')
  assert.equal(await pc.getByRole('button', { name: /^(Build|Change|Continue building) / }).count(), 0); await tour(pc, '2026 3 December')
  await month(pc, 'January 2027'); await button(pc, 'Build January').click(); await see(pc, 'of 32 days filled')
  assert.ok(await pc.locator('[aria-label="Previous month"]').isDisabled())
  await button(pc, 'Stop building').click(); assert.ok(await pc.locator('[aria-label="Previous month"]').isEnabled())
})

// ---------- Building the month on the calendar (#32) ----------
test('building February (#32): a Friday fills its package, the counts follow each click, and nobody else sees it until it is saved', async () => {
  await itIs('2027-01-15')
  const pc = await signIn('PC'); await build(pc, 'February 2027')
  await see(pc, 'Only you can see this until you save it.'); await see(pc, '6 of 28 days filled') // SC's Presidents' Day package
  assert.match(await cell(pc, '2027-02-04').innerText(), /with January/)
  const tc = () => pc.locator('.side .t tr', { hasText: 'TC' })
  const before = await tc().locator('td').last().innerText()

  await cell(pc, '2027-02-26').locator('.dn').click()
  await see(pc, 'The whole package: Mon Feb 22, Fri Feb 26 – Sun Feb 28, Thu Mar 4')
  assert.equal(await pc.locator('.day.preview').count(), 5, 'the days it would fill are outlined')
  await pick(pc, 'TC').click(); await see(pc, 'TC: Mon Feb 22, Fri Feb 26 – Sun Feb 28, Thu Mar 4.')
  for (const d of ['2027-02-22', '2027-02-26', '2027-02-27', '2027-02-28', '2027-03-04']) assert.match(await cell(pc, d).getAttribute('aria-label'), /on call TC in your draft/, d)
  await see(pc, '11 of 28 days filled')
  assert.deepEqual((await row(pc, 'TC')).at(-1), `${before} +5 = ${Number(before) + 5}`, 'total goes up 5, and shows the addition')
  assert.equal((await row(pc, 'TC'))[1], '2 +1 = 3', 'one weekend')

  // Clicking the same weekend again moves the whole package; Undo puts it back.
  await put(pc, '2027-02-27', 'MW'); assert.match(await cell(pc, '2027-03-04').getAttribute('aria-label'), /on call MW/)
  await button(pc, 'Undo').click(); assert.match(await cell(pc, '2027-03-04').getAttribute('aria-label'), /on call TC/)
  // Just one day: someone else takes the Thursday, and a later click on the weekend leaves it with them.
  await put(pc, '2027-03-04', 'JG', { just: true }); await put(pc, '2027-02-26', 'PD')
  await see(pc, 'PD: Mon Feb 22, Fri Feb 26 – Sun Feb 28. JG keeps Thu Mar 4.')

  // Nobody else sees it: not another scheduler, not a call taker.
  for (const who of ['PD', 'JG']) {
    const other = await signIn(who); await month(other, 'February 2027')
    assert.match(await cell(other, '2027-02-26').getAttribute('aria-label'), /, open$/, who)
  }
  // It's kept: leave, come back, and carry on where you left off.
  await refresh(pc); await build(pc, 'February 2027'); await see(pc, 'Picked up where you left off.')
  assert.match(await cell(pc, '2027-02-26').getAttribute('aria-label'), /on call PD in your draft/)
  assert.ok(await saveButton(pc).isDisabled(), 'days are still open')

  await finishDraft('PC', '2027-02-01'); await refresh(pc); await build(pc, 'February 2027'); await see(pc, '28 of 28 days filled · ready to save')
  await saveButton(pc).click(); await see(pc, 'Every day becomes confirmed, and everyone sees it.')
  await button(pc, 'Save and show everyone').click(); await see(pc, 'February 2027 is saved. Everyone can see it now.')
  assert.equal(await pc.locator('.build-bar').count(), 0)
  const jg = pages.JG; await refresh(jg); await month(jg, 'February 2027')
  assert.match(await cell(jg, '2027-02-26').getAttribute('aria-label'), /on call PD$/)
  assert.match(await cell(jg, '2027-03-04').getAttribute('aria-label'), /on call JG$/)
})

test("someone who's off is greyed out with why: one day off rules out the package, but not a day they're free (#32)", async () => {
  const jg = await signIn('JG'); await month(jg, 'March 2027'); await day(jg, 'Mar 4').click(); await button(jg, 'Request no call').click(); await see(jg, 'No-call request sent')
  const pc = await signIn('PC'); await approveAll(pc)
  await build(pc, 'February 2027'); await cell(pc, '2027-02-26').locator('.dn').click()
  assert.ok(await pick(pc, 'JG').isDisabled()); await see(pc, "Can't: approved for no call Thu Mar 4")
  assert.ok(await pick(pc, 'TC').isEnabled())
  await pc.locator('.day-popup .radios label', { hasText: /^ ?Just / }).click()
  assert.ok(await pick(pc, 'JG').isEnabled(), 'free on the Friday itself')
})

test('an approved day is never filled over by a package, but can be given away on purpose: Save says who loses it (#32)', async () => {
  await db.query("insert into assignments (day, person_id, source) select '2027-03-04', id, 'committed' from people where initials = 'MW'")
  const pc = await signIn('PC'); await build(pc, 'February 2027')
  await cell(pc, '2027-02-26').locator('.dn').click(); await see(pc, 'MW keeps Thu Mar 4 (holiday sign-up).')
  await pick(pc, 'TC').click(); await see(pc, 'TC: Mon Feb 22, Fri Feb 26 – Sun Feb 28. MW keeps Thu Mar 4.')
  assert.match(await cell(pc, '2027-03-04').getAttribute('aria-label'), /on call MW$/)

  await cell(pc, '2027-02-18').locator('.dn').click()
  await see(pc, "This is SC's holiday sign-up. You can give it to someone else: when you save February, SC gets an email saying so.")
  await pc.locator('.day-popup .radios label', { hasText: /^ ?Just / }).click(); await pick(pc, 'TC').click()
  assert.match(await cell(pc, '2027-02-18').innerText(), /TC\s*was SC/)
  await finishDraft('PC', '2027-02-01'); await refresh(pc); await build(pc, 'February 2027')
  await saveButton(pc).click(); await see(pc, 'SC loses Thu Feb 18 to TC (holiday sign-up)')
  await button(pc, 'Save and show everyone').click(); await see(pc, 'Emailed SC about the days they lost.')
  const { rows: [mail] } = await db.query("select body->>'to' as to from net.sent"); assert.equal(mail.to, 'sc@test')
})

test("waiting requests are listed in the bar, open on the calendar, and Save waits for them; days from a swap don't change (#32)", async () => {
  const tc = await signIn('TC'); await month(tc, 'February 2027'); await day(tc, 'Feb 9').click(); await button(tc, 'Request call').click(); await see(tc, 'Call request sent')
  await confirmDays({ '2027-02-10': 'SC' })
  const sc = await signIn('SC'); await month(sc, 'February 2027'); await day(sc, 'Feb 10').click()
  await sc.locator('.swap-box select').selectOption({ label: 'JG' }); await button(sc, 'Ask JG to take it').click(); await see(sc, 'Asked JG to take Wed Feb 10.')
  const jg = await signIn('JG'); await openOffer(jg); await answerOffer(jg, 'Confirm swap')

  const pd = await signIn('PD'); await build(pd, 'February 2027')
  await see(pd, 'Decide this request before you can save'); await shows(pd).first().click()
  await button(deciding(pd), 'Approve').click(); await see(pd, 'Approved. TC is on call Tue Feb 9.')
  await button(pd, 'Done').click(); assert.equal(await pd.locator('.build-bar .todo').count(), 0)
  await cell(pd, '2027-02-10').locator('.dn').click(); await see(pd, 'JG has this day from a swap, so it stays with them.')
})

// ---------- Each person's days that month, and the counts in view (#74) ----------
// A row of the counts: ['4', '2 +2 = 4', …]. Wherever there's a blue number, the top two have to add up to the bold one.
const row = async (page, who) => {
  const cells = await page.locator('.t tbody tr', { hasText: who }).locator('td').evaluateAll((l) => l.map((td) => [...td.querySelectorAll('.adding > span, :scope > span:not(.adding, .sr)')].map((x) => x.textContent)))
  return cells.map((c) => {
    if (c.length === 1) return c[0]
    assert.equal(c.length, 3); assert.ok(Math.abs(Number(c[0]) + Number(c[1]) - Number(c[2])) < 0.001, `${who}: ${c}`); assert.ok(Number(c[0]) >= 0, `${who}: ${c}`)
    return `${c[0]} ${c[1]} = ${c[2]}`
  })
}
const inPicker = async (page, who) => (await pick(page, who).innerText()).replace(/\s+/g, ' ')
const popupBox = (page) => page.locator('.day-popup').boundingBox()
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const closePopup = async (page) => { await button(page, 'Close').click(); await page.locator('.day-popup').waitFor({ state: 'detached' }) }
async function drag(page, x, y) { // by the heading, to where the pointer lets go
  const h = await page.locator('.day-popup h2').first().boundingBox()
  await page.mouse.move(h.x + 40, h.y + 8); await page.mouse.down(); await page.mouse.move(x, y, { steps: 8 }); await page.mouse.up()
}

test("while building, the blue numbers are each person's days that month, assigned ones included, in the counts and the picker, and every addition adds up (#74)", async () => {
  const pc = await signIn('PC'); await build(pc, 'January 2027'); await see(pc, '10 of 32 days filled')
  assert.deepEqual(await row(pc, 'SC'), ['2 +2 = 4', '1 +1 = 2', '2 +1 = 3', '7 +6 = 13'], 'before anything is filled in'); assert.deepEqual(await row(pc, 'JG'), ['0 +1 = 1', '0 +1 = 1', '0 +1 = 1', '0 +4 = 4'])
  assert.deepEqual(await row(pc, 'TC'), ['4', '2', '2', '12'], 'no days in January, no blue number'); await see(pc, 'The blue number is how many of those days are in January, your draft included, and above it is the rest of 2027.'); await tour(pc, 'month counts 1 before')
  await cell(pc, '2027-01-22').locator('.dn').click()
  assert.match(await inPicker(pc, 'TC'), /12 total \(0 days in Jan\) · 4 wkdy · 2 wknd/); assert.match(await inPicker(pc, 'SC'), /^SC 6 days in Jan · Can't: /); await pick(pc, 'TC').click()
  assert.deepEqual(await row(pc, 'TC'), ['4 +1 = 5', '2 +1 = 3', '2', '12 +4 = 16'], 'the Monday is MLK Day, and stays with SC') // Fri Jan 22 – Sun Jan 24, Thu Jan 28
  // From one person to another: both change, and Undo puts both back.
  await cell(pc, '2027-01-07').locator('.dn').click(); assert.match(await inPicker(pc, 'JG'), /^JG 4 days in Jan · On it now/); assert.match(await inPicker(pc, 'TC'), /16 total \(4 days in Jan\) · 5 wkdy · 3 wknd/); await closePopup(pc)
  await put(pc, '2027-01-07', 'PC', { just: true }); assert.deepEqual(await row(pc, 'JG'), ['0', '0 +1 = 1', '0 +1 = 1', '0 +3 = 3']); assert.deepEqual(await row(pc, 'PC'), ['0 +1 = 1', '0', '0', '0 +1 = 1'])
  await button(pc, 'Undo').click(); assert.deepEqual(await row(pc, 'JG'), ['0 +1 = 1', '0 +1 = 1', '0 +1 = 1', '0 +4 = 4']); assert.deepEqual(await row(pc, 'PC'), ['0', '0', '0', '0'])
  await put(pc, '2027-01-23', 'MW', { just: true }); assert.equal((await row(pc, 'MW'))[1], '1 +0.33 = 1.33', 'a third of a weekend')
  await button(pc, 'Actual').click(); assert.equal(await pc.locator('.t .delta').count(), 0, 'Actual has none'); await button(pc, 'Anticipated').click()
  await button(pc, 'Stop building').click(); assert.equal(await pc.locator('.t .delta').count(), 0)
  // December goes on into January 2028: those days are built with it, and the line says which year they count in.
  // They aren't in the 2027 counts, so the blue number leaves them out too. PC gets Mon Dec 27, Fri Dec 31 – Sun Jan 2 and Thu Jan 6.
  await build(pc, 'December 2027'); await see(pc, 'are in December, your draft included, and above it is the rest of 2027. Sat Jan 1 – Sun Jan 2, Thu Jan 6 count in 2028, so not here.')
  await put(pc, '2027-12-31', 'PC'); assert.deepEqual(await row(pc, 'PC'), ['0 +1 = 1', '0', '0 +1 = 1', '0 +2 = 2'], 'two of the five days are in 2027')
})

test("while building, the pop-up opens beside every day and off the counts, at any computer width (#74)", async () => {
  // Everyone has a day in January, so every row is an addition and the counts are as tall as they get.
  await db.query("insert into month_drafts (person_id, month, days) select id, '2027-01-01', (select jsonb_object_agg(d, p.id) from (values ('2027-01-05', 'MW'), ('2027-01-13', 'PC'), ('2027-01-19', 'TC'), ('2027-01-26', 'PD')) v(d, who) join people p on p.initials = v.who) from people where initials = 'PC'")
  const pc = await signIn('PC'); await build(pc, 'January 2027'); await see(pc, '14 of 32 days filled'); assert.equal(await pc.locator('.t .delta').count(), 16)
  const card = pc.locator('.side .card')
  const days = ['03', '04', '05', '06', '07', '08', '09', '27', '28', '29', '30'].map((d) => `2027-01-${d}`)
  for (const width of [1680, 1360, 1200]) {
    await pc.setViewportSize({ width, height: 900 })
    for (const d of days) {
      await cell(pc, d).locator('.dn').click(); const box = await popupBox(pc)
      assert.ok(!overlap(box, await card.boundingBox()), `${d} at ${width}`); const c = await cell(pc, d).boundingBox()
      const side = new Date(`${d}T12:00:00`).getDay() <= 3 ? 'right' : 'left' // Thursday on, the right would cover the counts
      assert.ok(Math.abs((side === 'right' ? box.x - c.x - c.width : c.x - box.x - box.width) - 8) < 2, `${d} at ${width}: beside the day, on its ${side}`)
      if (d === '2027-01-08' && width === 1360) await tour(pc, 'month counts 2 Friday')
      await closePopup(pc)
    }
  }
  await pc.setViewportSize({ width: 1000, height: 1300 }) // the counts are below the calendar here
  for (const d of days) { await cell(pc, d).locator('.dn').click(); assert.ok(!overlap(await popupBox(pc), await card.boundingBox()), `${d} at 1000`); await closePopup(pc) }
  // Not building: on the right, on top of the counts, until it's dragged off them (#75).
  await pc.setViewportSize({ width: 1360, height: 900 }); await button(pc, 'Stop building').click()
  await cell(pc, '2027-01-08').locator('.dn').click(); assert.ok((await popupBox(pc)).x > (await cell(pc, '2027-01-08').boundingBox()).x)
  await drag(pc, 300, 300); assert.ok(!overlap(await popupBox(pc), await card.boundingBox()), 'dragged off the counts')
})

test('the picker opens beside each day, and can be dragged by its heading while that day is open (#74)', async () => {
  await askAs('TC', 'no_call', '2027-02-09')
  const pc = await signIn('PC'); await pc.setViewportSize({ width: 1360, height: 1200 }) // room for the longest list wherever it's put
  await build(pc, 'February 2027'); const { width, height } = pc.viewportSize()
  const same = (a, b) => Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2
  const beside = async (d, side, what) => {
    const box = await popupBox(pc); const c = await cell(pc, d).boundingBox()
    const gap = side === 'right' ? box.x - (c.x + c.width) : c.x - (box.x + box.width); assert.ok(Math.abs(gap - 8) < 2, `${d} ${what}: ${gap} px from its ${side}`)
  }
  await cell(pc, '2027-02-02').locator('.dn').click(); await pc.locator('.day-popup h2').click(); await see(pc, 'Tuesday, Feb 2'); await beside('2027-02-02', 'right', 'after a click on the heading')

  // Let go over another day: still open, same day, nobody picked. It stays put when the page scrolls.
  const over = await cell(pc, '2027-02-12').boundingBox(); await drag(pc, over.x + 60, over.y + 40)
  await see(pc, 'Tuesday, Feb 2'); assert.equal(await cell(pc, '2027-02-02').getAttribute('aria-expanded'), 'true'); await see(pc, '6 of 28 days filled')
  const put1 = await popupBox(pc); assert.ok(Math.abs(put1.x + 40 - over.x - 60) < 30, 'it followed the pointer'); await tour(pc, 'month counts 3 dragged')
  await pc.evaluate(() => window.scrollBy(0, 40)); assert.ok(same(await popupBox(pc), put1), 'when the page scrolls')

  // Every day opens beside itself again: straight from one to the next, the same day reopened, after a pick, and with a request.
  await cell(pc, '2027-02-01').locator('.dn').click(); await see(pc, 'Monday, Feb 1'); await beside('2027-02-01', 'right', 'straight from another day')
  await drag(pc, 700, 200); await closePopup(pc); await cell(pc, '2027-02-01').locator('.dn').click(); await beside('2027-02-01', 'right', 'opened again')
  await drag(pc, 700, 200); await pick(pc, 'MW').click(); await cell(pc, '2027-02-26').locator('.dn').click(); await beside('2027-02-26', 'left', 'after a pick'); await closePopup(pc)
  await cell(pc, '2027-02-09').locator('.dn').click(); await drag(pc, 700, 200); const put2 = await popupBox(pc)
  await button(pc, 'Open TC no call request').click(); await deciding(pc).waitFor(); assert.ok(same(await popupBox(pc), put2), "the same day's request opens where the picker was"); await closePopup(pc)
  await pill(pc, 'Feb 9', 'TC no call').click(); await deciding(pc).waitFor(); await beside('2027-02-09', 'right', 'its request, opened again'); await closePopup(pc)

  // It can't leave the window, and letting go over someone's name picks nobody.
  await cell(pc, '2027-02-02').locator('.dn').click()
  for (const [x, y] of [[-200, -200], [width + 200, height + 200], [width + 200, -200], [-200, height + 200]]) {
    await drag(pc, x, y); const b = await popupBox(pc); assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height, `inside the window: ${JSON.stringify(b)}`)
  }
  await drag(pc, 300, 100); const h = await pc.locator('.day-popup h2').first().boundingBox(); const name = await pick(pc, 'PD').boundingBox()
  await pc.mouse.move(h.x + 40, h.y + 8); await pc.mouse.down(); await pc.mouse.move(name.x + 30, name.y + 20, { steps: 6 }); await pc.mouse.up()
  await see(pc, 'Tuesday, Feb 2'); assert.match(await cell(pc, '2027-02-02').innerText(), /Open/)
})

test('building with the keyboard alone, without dragging: the picker is off the counts, and both numbers follow (#74)', async () => {
  const pc = await signIn('PC'); await build(pc, 'January 2027')
  await cell(pc, '2027-01-08').focus(); await pc.keyboard.press('Enter'); await see(pc, 'Friday, Jan 8')
  assert.ok(!overlap(await popupBox(pc), await pc.locator('.side .card').boundingBox()))
  const at = () => pc.evaluate(() => document.activeElement.matches('.pick') && document.activeElement.querySelector('b').textContent)
  for (let i = 0; i < 10 && await at() !== 'PC'; i++) await pc.keyboard.press('Tab')
  assert.equal(await at(), 'PC'); await pc.keyboard.press('Enter'); await pc.locator('.day-popup').waitFor({ state: 'detached' })
  assert.deepEqual((await row(pc, 'PC')).at(-1), '0 +5 = 5'); assert.equal(await pc.evaluate(() => document.activeElement.dataset.day), '2027-01-08', 'back on the day')
})

test("the phone's build bar shows each person's days that month, whole at 390 and 360 px, and the picker stays a sheet (#74) (phone)", async () => {
  for (const width of [PHONE, SMALL]) {
    const pc = await signIn('PC', width); await build(pc, 'January 2027'); await see(pc, '10 of 32 filled')
    const lines = async () => (await pc.locator('.strip-line').evaluateAll((l) => l.map((x) => [...x.children].map((y) => y.textContent)))).slice(1, 4)
    assert.deepEqual(await lines(), [['Other', '0', '6', '0', '11', '7', '12'], ['+ Jan', '+4', '', '', '', '+6', ''], ['Total', '4', '6', '0', '11', '13', '12']]); assert.match(await strip(pc), /SC 13 total, 2 weekends, 6 days in January/)
    await tour(pc, `month counts phone ${width} 1 before`)
    await tap(pc.locator('.counts-strip')); assert.deepEqual((await row(pc, 'SC')).slice(0, 4), ['2 +2 = 4', '1 +1 = 2', '2 +1 = 3', '7 +6 = 13']); await tap(pc.locator('.counts-strip'))
    await tap(cell(pc, '2027-01-22').locator('.dn')); assert.match(await inPicker(pc, 'TC'), /12 total \(0 days in Jan\) · 4 wkdy/)
    const box = (await onScreen(pc)).sheet; const { height } = pc.viewportSize(); await tour(pc, `month counts phone ${width} 2 Friday`)
    if (!touch.has(pc)) await drag(pc, 100, 100)
    const now = (await onScreen(pc)).sheet; assert.deepEqual([Math.round(now.left), Math.round(now.right), Math.round(now.bottom), now.top], [0, width, height, box.top], 'still across the bottom')
    await tap(pick(pc, 'TC')); await see(pc, '14 of 32 filled'); assert.deepEqual((await lines()).map((l) => l.at(-1)), ['12', '+4', '16'])
    // Two digits in both, the widest it gets.
    await db.query("insert into assignments (day, person_id, source) select d::date, id, 'committed' from people, generate_series('2027-03-01'::date, '2027-04-20', '1 day') d where initials = 'PC' on conflict do nothing")
    await db.query("insert into month_drafts (person_id, month, days) select id, '2027-01-01', (select jsonb_object_agg(d::date::text, id) from generate_series('2027-01-19'::date, '2027-01-31', '1 day') d where d::date <> '2027-01-21') from people where initials = 'PC' on conflict (person_id, month) do update set days = excluded.days")
    await refresh(pc); await build(pc, 'January 2027'); await see(pc, '22 of 32 filled'); assert.deepEqual((await lines()).map((l) => l[3]), ['51', '+12', '63'])
    assert.deepEqual(await pc.locator('.strip-line > span').evaluateAll((l) => l.filter((x) => x.scrollWidth > x.clientWidth || x.getBoundingClientRect().height > 20).map((x) => x.innerText)), [], `one line each, not cut off at ${width}`)
    assert.equal(await sideways(pc), 0); await tour(pc, `month counts phone ${width} 3 widest`)
    await db.query("delete from month_drafts"); await db.query("delete from assignments where day between '2027-03-01' and '2027-04-20'")
  }
})

test('a phone screen can build a month without sideways scrolling, and call takers have no Build button (#32) (phone)', async () => {
  const jg = await signIn('JG'); await month(jg, 'February 2027')
  assert.equal(await jg.getByRole('button', { name: /^Build / }).count(), 0)
  const pc = await signIn('PC', PHONE); await build(pc, 'February 2027')
  await openMenu(pc); assert.equal(await pc.locator('.nav-link:has-text("Enter schedule")').count(), 0, 'Enter schedule is gone'); await tab(pc, 'Calendar')
  await put(pc, '2027-02-02', 'TC')
  assert.equal(await sideways(pc), 0)
})

test('call takers see no scheduler pages, and a phone screen has no sideways scrolling (phone)', async () => {
  const jg = await signIn('JG')
  for (const name of ['Approvals', 'Enter schedule']) assert.equal(await jg.locator(`.nav-link:has-text("${name}")`).count(), 0)
  const phone = await signIn('SC', PHONE)
  assert.equal(await sideways(phone), 0)
})

// ---------- On a phone (#53) ----------
// The checks with (phone) in their name are the iphone run (npm run test:iphone): there they tap on an iPhone 13's screen.
// Every other run clicks through them on a window as wide as one.
async function onScreen(page) { // where the pop-up and the chosen day are, once the sheet has slid up and the page has scrolled
  const where = () => page.evaluate(() => Object.fromEntries(['.day-popup', '.day.sel'].map((s) => [s, document.querySelector(s)?.getBoundingClientRect().toJSON()])))
  // On a slow machine the slide may not have started yet, and it would look still while it waits below the screen.
  await page.evaluate(() => Promise.all(document.querySelector('.day-popup').getAnimations().map((a) => a.finished)))
  for (let was = await where(), i = 0; i < 30; i++) {
    await page.waitForTimeout(150)
    const now = await where(); if (JSON.stringify(now) === JSON.stringify(was)) return { sheet: now['.day-popup'], day: now['.day.sel'] }
    was = now
  }
  throw new Error('The pop-up never stopped moving')
}

// Every day is on the screen, nothing scrolls sideways, and nothing in a day's box is cut off or sticks out of it (#11).
async function fits(page, what = '') {
  assert.equal(await sideways(page), 0, `${what}: no sideways scrolling`)
  assert.deepEqual(await page.evaluate(() => {
    const wrong = []
    const wrap = document.querySelector('.cal-wrap')
    if (wrap.scrollWidth > wrap.clientWidth) wrong.push('the calendar scrolls inside its box')
    for (const day of document.querySelectorAll('.cal .day')) {
      const box = day.getBoundingClientRect()
      if (box.left < 0 || box.right > document.documentElement.clientWidth) wrong.push(`${day.dataset.day} is off the screen`)
      for (const el of day.querySelectorAll('span:not(.sr), b')) {
        const r = el.getBoundingClientRect()
        const cut = el.clientWidth && el.scrollWidth > el.clientWidth + 1
        if (r.width && (cut || r.left < box.left || r.right > box.right || r.bottom > box.bottom)) wrong.push(`${day.dataset.day}: ${el.innerText}`)
      }
    }
    return wrong
  }), [], what)
}
// Buttons on the screen that are too short for a thumb (#11).
const short = (page, where) => page.locator(`${where} button:visible`).evaluateAll((l) => l.filter((b) => b.getBoundingClientRect().height < 43.5).map((b) => b.innerText))

test('signing in on a phone (phone)', async () => {
  const page = await openApp('JG', PHONE); assert.equal(await sideways(page), 0)
  await tap(page.getByLabel('Email', { exact: true })); await page.getByLabel('Email', { exact: true }).fill('jg@test')
  await tap(page.getByLabel('Password')); await page.getByLabel('Password').fill('not-a-real-one')
  await tap(button(page, 'Sign in')); await page.waitForSelector('.topbar')
  assert.equal(await page.innerText('h1'), 'December 2026'); await openMenu(page); assert.match(await page.innerText('.whoami'), /JG/)
})

test('the calendar on a phone: opens on this month, goes to the next and the one before, every day fits across, and nothing scrolls sideways (phone)', async () => {
  const jg = await signIn('JG', PHONE)
  assert.equal(await jg.innerText('h1'), 'December 2026'); assert.equal(await jg.locator('.day.today:not(.out)').count(), 1)
  await tap(button(jg, 'Next month')); await jg.locator('h1', { hasText: 'January 2027' }).waitFor(); await fits(jg)
  await tap(button(jg, 'Previous month')); await tap(button(jg, 'Previous month')); await jg.locator('h1', { hasText: 'November 2026' }).waitFor()
  await fits(jg)
})

test('the day pop-up on a phone is a sheet across the bottom that keeps the day in view, and closes (phone)', async () => {
  const jg = await signIn('JG', PHONE); const { width, height } = jg.viewportSize()
  await tap(day(jg, 'Dec 30')); await see(jg, 'Wednesday, Dec 30') // the last week, which the sheet would cover
  const { sheet, day: box } = await onScreen(jg)
  assert.deepEqual([Math.round(sheet.left), Math.round(sheet.right), Math.round(sheet.bottom)], [0, width, height], 'across the bottom of the screen')
  assert.ok(box.top >= 0 && box.bottom <= sheet.top, `the day shows above it (day ${box.top}–${box.bottom}, sheet from ${sheet.top})`)
  await tap(button(jg, 'Close')); await jg.locator('.day-popup').waitFor({ state: 'detached' })
  assert.equal(await sideways(jg), 0)
})

test('a call request sent from a phone shows red on its day (phone)', async () => {
  const jg = await signIn('JG', PHONE); await month(jg, 'April 2027')
  await tap(day(jg, 'Apr 20')); await tap(button(jg, 'Request call')); await see(jg, 'Call request sent')
  await tap(button(jg, 'Close')); await jg.locator('.day-popup').waitFor({ state: 'detached' })
  const tag = day(jg, 'Apr 20').locator('.chip.pending', { hasText: 'JG call' }); await tag.waitFor()
  assert.equal(await tag.evaluate((t) => getComputedStyle(t).borderTopColor), 'rgb(180, 35, 24)', 'red, as a waiting request')
})

// ---------- The phone layout (#11) ----------
const askAs = async (who, type, days) => {
  const { rows: [p] } = await db.query('select auth_user_id as id from people where initials = $1', [who])
  await db.exec('begin'); await callAs(db, p.id, 'submit_request', Array.isArray(days) ? { p_type: type, p_days: days } : { p_type: type, p_start: days }); await db.exec('commit')
}
// A busy February 2027: every kind of tag, waiting and approved, two on one day, and a vacation next to a weekend.
async function busyFebruary() {
  await onVacation('TC', ['2027-02-22', '2027-02-23', '2027-02-24'], 'MW'); await onVacation('MW', ['2027-02-23'], 'PD')
  await askAs('JG', 'call', '2027-02-26'); await askAs('PD', 'no_call', '2027-02-09'); await askAs('MW', 'call', '2027-02-10')
  await askAs('SC', 'vacation', ['2027-02-24', '2027-02-25']); await askAs('JG', 'no_call', '2027-02-10')
}
const bar = (page) => page.locator('.phone-bar')
const strip = (page) => page.locator('.counts-strip').getAttribute('aria-label')
const top = (page) => page.locator('.cal').evaluate((c) => c.getBoundingClientRect().top + window.scrollY)

test('styles.css and the app agree on what a phone is, and none of it is for paper (#11) (phone)', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8')
  const queries = [...css.matchAll(/@media ([^{]*840px[^{]*) \{/g)].map((m) => m[1])
  assert.ok(queries.length > 0); assert.deepEqual([...new Set(queries)], [PHONE_WIDTHS]); assert.match(PHONE_WIDTHS, /^screen and /)
})

test('a busy month fits a 390 and a 360 px screen with no tag cut off, and starts in the top half of the screen (#11) (phone)', async () => {
  await busyFebruary()
  for (const width of [PHONE, SMALL]) {
    const pc = await signIn('PC', width); await fits(pc, `December at ${width}`); await whole(pc, `phone ${width} December`)
    await month(pc, 'February 2027'); await pc.evaluate(() => document.fonts.ready); await fits(pc, `February at ${width}`)
    assert.match(await cell(pc, '2027-02-09').innerText(), /PD\s+no call/); assert.match(await cell(pc, '2027-02-26').innerText(), /JG\s+call/); assert.match(await cell(pc, '2027-02-24').innerText(), /SC\s+vac/)
    assert.deepEqual(await away(pc, '2027-02-23'), ['MW vac', 'TC vac']); assert.match(await cell(pc, '2027-02-15').innerText(), /Holiday/)
    assert.ok(await top(pc) < 332, `starts ${await top(pc)} px down, and an iPhone 13 shows 664`)
    const todo = button(pc, '5 requests to decide'); assert.equal(await pc.locator('.todo .waiting').count(), 0); assert.deepEqual(await short(pc, '.main'), [])
    await whole(pc, `phone ${width} February`)
    await tap(todo); await pc.locator('.todo .waiting li').nth(4).waitFor(); assert.deepEqual(await short(pc, '.todo'), []); await tap(todo)
    await build(pc, 'February 2027'); await fits(pc, `building at ${width}`); assert.ok(await top(pc) < 332, `building: starts ${await top(pc)} px down`); await tour(pc, `phone ${width} building February`)
    await month(pc, 'July 2027'); await fits(pc, `July at ${width}`); await month(pc, 'November 2027'); await fits(pc, `building November at ${width}`)
    await tap(cell(pc, '2027-11-25').locator('.dn')); await pc.locator('.day-popup').getByText('Thanksgiving').waitFor(); await tap(button(pc, 'Close')) // the day's sheet gives the name
    const jg = await signIn('JG', width); await startVacation(jg, '2027-04-12'); await tap(cell(jg, '2027-04-16').locator('.dn')); await cell(jg, '2027-04-17').getByText('Blocked').waitFor(); await fits(jg, `asking for vacation at ${width}`)
  }
})

test('a red tag opens its request on a phone, and so does its button in the day, which is big enough for a thumb (#11) (phone)', async () => {
  await busyFebruary(); const pc = await signIn('PC', PHONE); await month(pc, 'February 2027')
  await tap(pill(pc, 'Feb 9', 'PD no call')); await deciding(pc).getByText('PD · no call').waitFor(); await tap(button(pc, 'Close'))
  await tap(cell(pc, '2027-02-10').locator('.dn')); await pc.locator('.day-popup').waitFor(); assert.equal(await deciding(pc).count(), 0)
  assert.deepEqual(await short(pc, '.day-popup'), [])
  await tap(button(pc, 'Open MW call request')); await deciding(pc).getByText('MW · call').waitFor(); assert.deepEqual(await short(pc, '.day-popup'), [])
  await tap(button(deciding(pc), 'Approve')); await see(pc, 'Approved. MW is on call Wed Feb 10.')
})

// Three requests for Wed Feb 10, whatever kind: JG asked first, then SC, then MW. Sent times are set here, so they're always the same.
const SENT = { JG: '2026-12-16T17:41:00Z', SC: '2026-12-16T17:44:00Z', MW: '2026-12-16T17:52:00Z' }
async function sameDay() {
  await askAs('MW', 'no_call', '2027-02-10'); await askAs('JG', 'vacation', ['2027-02-10']); await askAs('SC', 'call', '2027-02-10') // saved in another order, so only the sent time can sort them
  for (const [who, at] of Object.entries(SENT)) await db.query('update requests set created_at = $2 where person_id = (select id from people where initials = $1)', [who, at])
}
const plain = (t) => t.replace(/\s+/g, ' ').replace(/ at (?=\d)/g, ', ').trim() // some browsers write "Dec 16 at 5:44 PM", others "Dec 16, 5:44 PM"
const lines = async (locator) => (await locator.allInnerTexts()).map(plain)

test('requests for the same day: the first one is on top, on the calendar, in the day and in the lists to decide (#72) (phone)', async () => {
  await sameDay()
  for (const width of [1680, 1360, 1000, PHONE, SMALL]) {
    const phone = width <= PHONE; const pc = await signIn('PC', width); await month(pc, 'February 2027'); await pc.evaluate(() => document.fonts.ready)
    const stacked = async (when) => {
      const chips = cell(pc, '2027-02-10').locator('.chip')
      assert.deepEqual((await lines(chips)).map((t) => t.slice(0, 2)), ['JG', 'SC', 'MW'], when)
      const at = await chips.evaluateAll((l) => l.map((c) => { const r = c.getBoundingClientRect(); return { top: r.top, bottom: r.bottom } }))
      assert.ok(at[0].bottom <= at[1].top && at[1].bottom <= at[2].top, `${when}: one under the other, ${JSON.stringify(at)}`)
      if (phone) await fits(pc, when)
    }
    const toDecide = async (when) => {
      if (phone) await tap(pc.locator('.fold-btn'))
      assert.deepEqual((await lines(pc.locator('.waiting li b'))), ['JG vacation', 'SC call', 'MW no call'], when)
      if (phone) await tap(pc.locator('.fold-btn'))
    }
    const popUp = async (when) => {
      await tap(cell(pc, '2027-02-10').locator('.dn')); await pc.locator('.day-popup .chip-btn').first().waitFor()
      assert.deepEqual(await pc.locator('.day-popup .chip-btn').evaluateAll((l) => l.map((b) => b.getAttribute('aria-label'))), ['Open JG vacation request', 'Open SC call request', 'Open MW no call request'], when)
      await tap(button(pc, 'Close')); await pc.locator('.day-popup').waitFor({ state: 'detached' })
    }
    await stacked(`calendar at ${width}`); await toDecide(`list at ${width}`); await popUp(`pop-up at ${width}`); await whole(pc, `same day ${width} calendar`)
    await build(pc, 'February 2027'); await stacked(`building at ${width}`); await toDecide(`building, list at ${width}`); await popUp(`building, pop-up at ${width}`)
  }
})

test("the card says whose request came before whose, by initials, whichever one is open (#72) (phone)", async () => {
  await sameDay()
  const says = { // the open request, then the line for each of the others
    JG: ['first', `SC also asked for call Wed Feb 10, sent ${sentAt(SENT.SC)}. JG's request came before SC's.`, `MW also asked for no call Wed Feb 10, sent ${sentAt(SENT.MW)}. JG's request came before MW's.`],
    SC: ['second', `JG also asked for vacation Wed Feb 10, sent ${sentAt(SENT.JG)}. JG's request came before SC's.`, `MW also asked for no call Wed Feb 10, sent ${sentAt(SENT.MW)}. SC's request came before MW's.`],
    MW: ['third', `JG also asked for vacation Wed Feb 10, sent ${sentAt(SENT.JG)}. JG's request came before MW's.`, `SC also asked for call Wed Feb 10, sent ${sentAt(SENT.SC)}. SC's request came before MW's.`],
  }
  for (const width of [1360, PHONE, SMALL]) {
    const pc = await signIn('PC', width); await month(pc, 'February 2027')
    for (const [who, [place, ...others]] of Object.entries(says)) {
      await tap(cell(pc, '2027-02-10').locator('.chip.opens', { hasText: who })); await deciding(pc).getByRole('heading', { name: new RegExp(`^${who} · `) }).waitFor()
      await deciding(pc).getByText(`came in ${place}`).waitFor()
      assert.deepEqual(await lines(deciding(pc).locator('ul').first().locator('li')), others.map(plain), `${who} at ${width}`)
      assert.doesNotMatch(await deciding(pc).innerText(), /this one/); assert.equal(await sideways(pc), 0)
      if (who !== 'MW') { await onScreen(pc); await tour(pc, `same day ${width} ${who} open`) }
      await tap(button(pc, 'Close')); await pc.locator('.day-popup').waitFor({ state: 'detached' })
    }
  }
})

test('decided requests for the same day go oldest first in the pop-up too, and My requests goes by date (#72, #84)', async () => {
  await sameDay(); await askAs('JG', 'no_call', '2027-02-17')
  await db.query("update requests set status = 'denied', decided_by = (select id from people where initials = 'PC'), decided_at = now() where person_id in (select id from people where initials in ('JG', 'SC')) and days = '{2027-02-10}'")
  const pd = await signIn('PD'); await month(pd, 'February 2027'); await cell(pd, '2027-02-10').locator('.dn').click()
  const decided = pd.locator('.day-popup .mine-box', { hasText: 'Already decided' }).locator('li'); await decided.nth(1).waitFor()
  assert.deepEqual((await lines(decided)).map((t) => t.slice(0, 2)), ['JG', 'SC'])
  const jg = await signIn('JG'); await tab(jg, 'My requests')
  assert.match((await lines(jg.locator('.main')))[0], /Feb 10.+Feb 17/)
})

test('a phone leaves out a last week that has nothing to do with the month, and a computer keeps it (#11) (phone)', async () => {
  const jg = await signIn('JG', PHONE); const lastDay = (page) => page.locator('.cal .day').last().getAttribute('data-day')
  for (const [name, last] of [['December 2026', '2027-01-02'], ['February 2027', '2027-03-06'], ['April 2027', '2027-05-08'], ['July 2027', '2027-08-07']]) {
    await month(jg, name); assert.equal(await lastDay(jg), last, name)
  }
  const wide = await signIn('SC'); assert.equal(await lastDay(wide), '2027-01-09')
  await wide.setViewportSize({ width: 840, height: 900 }); await wide.waitForFunction(() => document.querySelectorAll('.day').length === 35); assert.equal(await lastDay(wide), '2027-01-02')
  await wide.setViewportSize({ width: 841, height: 900 }); await wide.waitForFunction(() => document.querySelectorAll('.day').length === 42)
})

test("the menu on a phone: one button with a number for everything waiting, and it closes after a choice, a tap outside or Esc (#11) (phone)", async () => {
  await confirmDays({ '2027-04-20': 'JG' }); await askAs('SC', 'call', '2027-04-21'); await askAs('TC', 'no_call', '2027-04-27')
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 20').click(); await jg.selectOption('.swap-box select', { label: 'PC' })
  await button(jg, 'Ask PC to take it').click(); await see(jg, 'Asked PC to take')
  const pc = await signIn('PC', PHONE); const menu = pc.locator('.menu-btn'); const list = pc.locator('.phone-menu')
  assert.match(await menu.innerText(), /^Menu\s*3/, 'two requests and a swap'); assert.equal(await pc.locator('.nav-link').count(), 0)
  await tap(menu); await tour(pc, 'phone menu'); assert.deepEqual(await short(pc, '.topbar'), [])
  assert.match(await list.locator('.nav-link', { hasText: 'Approvals' }).innerText(), /2$/); assert.match(await list.locator('.nav-link', { hasText: 'My requests' }).innerText(), /My requests\s*1/)
  assert.match(await list.innerText(), /Signed in as PC · scheduler/); assert.equal(await sideways(pc), 0)
  await pc.keyboard.press('Escape'); await list.waitFor({ state: 'detached' })
  await tap(menu); const { height } = pc.viewportSize()
  if (touch.has(pc)) await pc.touchscreen.tap(20, height - 40); else await pc.mouse.click(20, height - 40)
  await list.waitFor({ state: 'detached' }); assert.equal(await pc.locator('.day-popup').count(), 0, 'the tap only closes the menu')
  await tap(menu); await tap(button(list, 'Settings')); await list.waitFor({ state: 'detached' }); assert.equal(await pc.innerText('h1'), 'Settings')
  await tap(menu); await tap(button(list, 'Sign out')); await pc.locator('input[type=password]').waitFor()
  const sc = await signIn('SC', PHONE); assert.equal(await sc.locator('.menu-btn').innerText(), 'Menu', 'no number when nothing waits')
})

test('building on a phone: a bar stays at the bottom with the counts, how far along, More, Undo and Save (#11) (phone)', async () => {
  const pc = await signIn('PC', PHONE); await build(pc, 'February 2027'); await see(pc, '6 of 28 filled')
  const { height } = pc.viewportSize()
  const stays = async (when) => { const b = await bar(pc).boundingBox(); assert.ok(Math.abs(b.y + b.height - height) < 2, `${when}: ${JSON.stringify(b)} of ${height}`) }
  const clear = async (when) => {
    await pc.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); const end = await pc.locator('.side').boundingBox(); const b = await bar(pc).boundingBox()
    assert.ok(end.y + end.height <= b.y, `${when}: the end of the page scrolls clear of the bar`); await stays(when)
  }
  await stays('at the top'); await clear('scrolled down'); assert.match(await strip(pc), /TC 12 total, 2 weekends/); assert.match(await strip(pc), /PC 0 total, 0 weekends/)
  await put(pc, '2027-02-26', 'TC'); await see(pc, '11 of 28 filled'); assert.match(await strip(pc), /TC 17 total, 3 weekends/); await clear('after a sheet has closed'); await tour(pc, 'phone build bar')

  await tap(pc.locator('.counts-strip')); const panel = pc.locator('.bar-panel'); await panel.getByRole('button', { name: 'Actual' }).waitFor(); assert.deepEqual(await short(pc, '.phone-bar'), [])
  assert.deepEqual((await row(pc, 'TC')).slice(0, 4), ['4 +2 = 6', '2 +1 = 3', '2', '12 +5 = 17']); await tap(button(panel, 'Actual')); assert.match(await panel.locator('tr', { hasText: 'TC' }).innerText(), /0$/)
  await tour(pc, 'phone build bar counts'); assert.match(await strip(pc), /TC 17 total/, 'the bar always counts the draft'); await tap(pc.locator('.counts-strip')); await panel.waitFor({ state: 'detached' })
  await tap(pc.locator('.bar-row .progress')); assert.match(await panel.innerText(), /Still open: Mon Feb 1 – Wed Feb 3, .*Tue Feb 23/); await pc.keyboard.press('Escape'); await panel.waitFor({ state: 'detached' })

  await tap(button(pc, 'Undo')); await see(pc, '6 of 28 filled'); assert.match(await strip(pc), /TC 12 total/); assert.ok(await button(pc, 'Undo').isDisabled())
  await put(pc, '2027-02-02', 'TC'); await tap(button(pc, 'More')); await tap(button(panel, 'Start over')); await see(pc, "This takes out all 1 day you've filled in."); await tap(button(panel, 'Keep my draft')); await see(pc, '7 of 28 filled')
  await tap(button(pc, 'More')); await tap(button(panel, 'Start over')); await tap(button(panel, 'Start over')); await see(pc, '6 of 28 filled')
  await tap(button(pc, 'More')); await tap(button(panel, 'Stop building')); await bar(pc).waitFor({ state: 'detached' }); assert.equal(await pc.evaluate(() => document.documentElement.style.getPropertyValue('--build-bar')), '', 'the room it took is given back')
})

test("saving from a phone: who loses which day is asked first, why it was refused shows at the bottom, and so does a draft that wasn't kept (#11) (phone)", async () => {
  await db.query("insert into month_drafts (person_id, month, days) select p.id, '2027-02-01', jsonb_build_object('2027-02-15', j.id) from people p, people j where p.initials = 'PC' and j.initials = 'JG'")
  await finishDraft('PC', '2027-02-01')
  const pc = await signIn('PC', PHONE); await build(pc, 'February 2027'); await see(pc, '28 of 28 filled')
  await tap(saveButton(pc)); const panel = pc.locator('.bar-panel'); assert.match(await panel.innerText(), /SC loses Mon Feb 15 to JG \(holiday sign-up\)/); await tour(pc, 'phone saving'); await tap(button(panel, 'Not yet'))
  await askAs('MW', 'vacation', ['2027-02-24']) // after this page loaded
  await tap(saveButton(pc)); await tap(button(panel, 'Save and show everyone')); await panel.getByText("Nothing was saved. February 2027 isn't ready yet.").waitFor()
  await button(pc, 'Decide this request before you can save').waitFor(); assert.ok(await saveButton(pc).isDisabled())
  await pc.route(/rpc\/save_draft/, (r) => r.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"message":"no connection"}' }))
  await tap(button(pc, 'More')); await tap(button(panel, 'Start over')); await tap(button(panel, 'Start over'))
  await bar(pc).locator('.bar-buttons').getByText("Couldn't save your draft: no connection").waitFor()
  await pc.unroute(/rpc\/save_draft/); await db.query("delete from requests where status = 'pending'"); await finishDraft('PC', '2027-02-01'); await refresh(pc); await build(pc, 'February 2027'); await see(pc, '28 of 28 filled')
  await pc.evaluate(() => window.scrollTo(0, 99999)); await tap(saveButton(pc)); await tap(button(panel, 'Save and show everyone')); await see(pc, 'February 2027 is saved.')
  await pc.waitForFunction(() => window.scrollY === 0); assert.equal(await bar(pc).count(), 0)
})

test("the Counts page on a phone is two short tables that fit, and one on a computer (#11) (phone)", async () => {
  for (const width of [PHONE, SMALL]) {
    const jg = await signIn('JG', width); await tab(jg, 'Counts'); await jg.getByLabel('Year').selectOption('2026')
    const heads = await jg.locator('.card').first().locator('table').evaluateAll((l) => l.map((t) => [...t.querySelectorAll('thead th')].map((h) => h.textContent)))
    assert.deepEqual(heads, [['Name', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Total'], ['Name', 'Weekends', 'Holidays', 'To 9 weekends']])
    assert.equal(await sideways(jg), 0); assert.deepEqual(await jg.locator('th, td').evaluateAll((l) => l.filter((c) => { const r = document.createRange(); r.selectNodeContents(c); const t = r.getBoundingClientRect(); const b = c.getBoundingClientRect(); return t.width && (t.left < b.left + 2 || t.right > b.right - 2) }).map((c) => c.textContent)), [], 'no number or heading is cut off')
    await whole(jg, `phone ${width} Counts page`)
  }
  const wide = await signIn('SC'); await tab(wide, 'Counts'); assert.equal(await wide.locator('.card').first().locator('table').count(), 1)
})

// ---------- A swap waiting for you (#29) ----------
const myRequestsTab = (page) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: /^My requests/ })

test('the menu counts the swaps waiting for your answer, and the count goes away once you answer (#29)', async () => {
  await confirmDays({ '2027-04-20': 'JG', '2027-04-21': 'JG' })
  const tc = await signIn('TC'); assert.equal(await myRequestsTab(tc).innerText(), 'My requests', 'nothing waiting yet')
  const jg = await signIn('JG')
  for (const d of ['Apr 20', 'Apr 21']) {
    await month(jg, 'April 2027'); await day(jg, d).click(); await jg.selectOption('.swap-box select', { label: 'TC' })
    await button(jg, 'Ask TC to take it').click(); await see(jg, 'Asked TC to take'); await refresh(jg)
  }
  assert.equal(await myRequestsTab(jg).innerText(), 'My requests', "JG's own offers wait on TC, so they don't count for JG")

  await refresh(tc)
  assert.match(await myRequestsTab(tc).innerText(), /^My requests\s*2/); await see(tc, '2 swaps waiting for your answer')
  mkdirSync(TOUR, { recursive: true }); await tc.screenshot({ path: `${TOUR}swaps waiting in the menu.png`, animations: 'disabled' })
  await openOffer(tc); await answerOffer(tc, 'Confirm swap')
  await myRequestsTab(tc).getByText('1 swap waiting for your answer').waitFor()
  await openOffer(tc); await answerOffer(tc, 'Decline')
  await myRequestsTab(tc).locator('.badge').waitFor({ state: 'detached' })
  assert.equal(await myRequestsTab(tc).innerText(), 'My requests')
  await refresh(jg); await myRequestsTab(jg).getByText('2 new changes').waitFor() // both answers are news to JG (#84)
})

// ---------- Someone else's day is a swap, not a request (#35) ----------
test("a day someone else has: no Request call, who has it, and Ask them to swap; it moves once they confirm (#35)", async () => {
  await confirmDays({ '2027-04-19': 'SC', '2027-04-23': 'SC', '2027-04-24': 'SC', '2027-04-25': 'SC', '2027-04-29': 'SC' })
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 24').click()
  await see(jg, "SC already has Fri Apr 23 – Sun Apr 25. A day someone already has can't be requested. To get it, swap with SC.")
  assert.equal(await jg.getByText('A call request here covers').count(), 0)
  assert.equal(await button(jg, 'Request call').count(), 0)
  assert.ok(await button(jg, 'Request no call').isEnabled(), 'no call is still yours to ask for')
  await jg.getByLabel('Just Saturday, Apr 24').check()
  assert.ok(await jg.getByLabel(/All SC's days in this package \(Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29\)/).isVisible())
  mkdirSync(TOUR, { recursive: true }); await jg.screenshot({ path: `${TOUR}ask to swap.png`, animations: 'disabled' })
  await button(jg, 'Ask SC for it').click(); await see(jg, 'Asked SC for Sat Apr 24. It takes effect when they confirm.')
  await tab(jg, 'My requests'); await see(jg, 'You asked SC for it'); await see(jg, 'Waiting for SC to answer')

  const sc = await signIn('SC'); await see(sc, '1 swap waiting for your answer') // #29
  await tab(sc, 'My requests'); await see(sc, 'JG asks you for it'); await openOffer(sc); await answerOffer(sc, 'Confirm swap')
  await refresh(jg); await month(jg, 'April 2027')
  for (const [d, who] of [['Apr 23', 'SC'], ['Apr 24', 'JG'], ['Apr 25', 'SC']]) assert.match(await day(jg, d).getAttribute('aria-label'), new RegExp(`on call ${who}`), d)
  const pc = await signIn('PC'); await tab(pc, 'Approvals'); await see(pc, 'JG took Sat Apr 24 from SC')
})

test('after the request deadline, a day someone has can still be asked for, up to the day itself (#35)', async () => {
  await confirmDays({ '2027-01-05': 'TC' })
  const jg = await signIn('JG'); await month(jg, 'January 2027'); await day(jg, 'Jan 5').click()
  await see(jg, 'Changes to call now happen through swaps.')
  await button(jg, 'Ask TC for it').click(); await see(jg, 'Asked TC for Tue Jan 5.')
})

// ---------- Trades (#36) ----------
const swapBox = (page) => page.locator('.swap-box')
const callOn = async (page, days) => { for (const [d, who] of Object.entries(days)) assert.match(await day(page, d).getAttribute('aria-label'), new RegExp(`on call ${who}`), d) }

test('a trade from your own day: pick one of theirs, both sides are spelled out, and both move once they confirm (#36)', async () => {
  await confirmDays({ '2027-03-06': 'JG', '2027-03-13': 'TC', '2027-03-14': 'TC', '2027-03-16': 'SC' })
  const jg = await signIn('JG'); await month(jg, 'March 2027'); await day(jg, 'Mar 6').click()
  assert.equal(await jg.getByLabel(/^Trade for/).count(), 0, 'first choose who')
  assert.ok(await button(jg, 'Ask someone to take it').isDisabled())
  await jg.selectOption('.swap-box select', { label: 'TC' })
  await see(jg, "TC takes Sat Mar 6. You don't take a day back.") // giving it away is still what happens if you change nothing
  await jg.getByLabel("Trade for one of TC's days").check()
  assert.ok(await button(jg, 'Offer TC this trade').isDisabled(), 'a trade needs a day back')
  assert.equal(await swapBox(jg).getByLabel('Tue Mar 16').count(), 0, "only TC's days are listed")
  await swapBox(jg).getByLabel('Sat Mar 13').check(); await see(jg, 'TC takes Sat Mar 6. You take Sat Mar 13.')
  mkdirSync(TOUR, { recursive: true }); await jg.screenshot({ path: `${TOUR}trade from your own day.png`, animations: 'disabled' })
  await button(jg, 'Offer TC this trade').click(); await see(jg, 'Trade offered to TC. TC takes Sat Mar 6. You take Sat Mar 13. Nothing changes until they confirm.')
  await jg.waitForFunction(() => { const el = document.querySelector('.day-popup .result'); const box = el.closest('.day-popup').getBoundingClientRect(); return el.getBoundingClientRect().bottom <= box.bottom + 1 }) // in view, not below the fold
  await callOn(jg, { 'Mar 6': 'JG', 'Mar 13': 'TC' })
  await tab(jg, 'My requests'); await see(jg, 'Waiting for TC to answer'); await see(jg, 'TC takes Sat Mar 6. You take Sat Mar 13.')

  const tc = await signIn('TC'); await tab(tc, 'My requests')
  await see(tc, 'JG offers you a trade'); await see(tc, 'You take Sat Mar 6. JG takes Sat Mar 13.')
  await tour(tc, 'trade on My requests'); await openOffer(tc); await tour(tc, 'trade to confirm'); await answerOffer(tc, 'Confirm trade')
  await month(tc, 'March 2027'); await callOn(tc, { 'Mar 6': 'TC', 'Mar 13': 'JG', 'Mar 14': 'TC' })
  const pc = await signIn('PC'); await tab(pc, 'Approvals'); await see(pc, 'TC took Sat Mar 6 from JG; JG took Sat Mar 13 from TC')
})

test("a trade from their day: offer yours in return, a whole package for one day too, and going back to just asking (#36)", async () => {
  await confirmDays({ '2027-04-20': 'SC', '2027-04-19': 'JG', '2027-04-23': 'JG', '2027-04-24': 'JG', '2027-04-25': 'JG', '2027-04-29': 'JG' })
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 20').click()
  await see(jg, "You take Tue Apr 20. SC doesn't get a day back.")
  await jg.getByLabel('Trade: offer one of my days in return').check()
  const pack = swapBox(jg).locator('.day-choices-list > div', { hasText: 'Sat Apr 24' })
  await pack.getByLabel('All 5 of these days').check()
  await see(jg, 'SC takes Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29. You take Tue Apr 20.')
  await pack.getByLabel('Thu Apr 29').uncheck(); assert.equal(await pack.getByLabel('All 5 of these days').isChecked(), false)
  await see(jg, 'SC takes Mon Apr 19, Fri Apr 23 – Sun Apr 25. You take Tue Apr 20.')
  await jg.getByLabel('Just ask for it').check(); await see(jg, "You take Tue Apr 20. SC doesn't get a day back.") // the ticked days aren't sent
  await button(jg, 'Ask SC for it').click(); await see(jg, 'Asked SC for Tue Apr 20.')
  assert.deepEqual((await db.query('select give_days::text[] as give, take_days::text[] as take from swaps')).rows, [{ give: [], take: ['2027-04-20'] }])
})

test('a trade warns about time off on either side, and says so when there is nothing to trade (#36)', async () => {
  await itIs('2027-01-01') // PC's last call of 2026 has passed, and PC has none in 2027
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 27').click(); await button(jg, 'Request no call').click(); await see(jg, 'No-call request sent')
  await approveAll(await signIn('PC')); await confirmDays({ '2027-04-20': 'JG', '2027-04-27': 'TC' })
  await refresh(jg); await month(jg, 'April 2027'); await day(jg, 'Apr 20').click(); await jg.selectOption('.swap-box select', { label: 'TC' })
  await jg.getByLabel("Trade for one of TC's days").check(); await swapBox(jg).getByLabel("Tue Apr 27 (you're off)").check()
  await see(jg, "You're approved for no call Tue Apr 27. If TC confirms, you're on call and no longer off then.")
  await jg.selectOption('.swap-box select', { label: 'PC' }); await see(jg, 'PC has no call days coming up to trade.')
  assert.ok(await button(jg, 'Offer PC this trade').isDisabled())
})

test('offering a trade from a phone (#36) (phone)', async () => {
  await confirmDays({ '2027-01-05': 'JG', '2027-01-12': 'TC', '2027-01-13': 'TC' })
  const jg = await signIn('JG', PHONE); await month(jg, 'January 2027'); await tap(day(jg, 'Jan 5'))
  await jg.selectOption('.swap-box select', { label: 'TC' }); await tap(jg.getByLabel("Trade for one of TC's days"))
  await tap(swapBox(jg).getByLabel('Tue Jan 12')); await see(jg, 'TC takes Tue Jan 5. You take Tue Jan 12.')
  mkdirSync(TOUR, { recursive: true }); await jg.screenshot({ path: `${TOUR}trade on a phone.png`, animations: 'disabled' })
  await tap(button(jg, 'Offer TC this trade')); await see(jg, 'Trade offered to TC.')
  assert.equal(await jg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0)
})

// ---------- A swap offer on the calendar (#75) ----------
// Offers a swap straight in the database, as the person offering, for setting up a check. Returns its id.
async function offerAs(from, to, give, take = [], note) {
  const { rows: [p] } = await db.query('select id from people where initials = $1', [to])
  await db.exec('begin'); const id = await callAs(db, await userOf(from), 'propose_swap', { p_to: p.id, p_give: give, p_take: take, ...(note && { p_note: note }) }); await db.exec('commit')
  return id
}
const offerDays = async (page) => { await page.locator('.day.preview').first().waitFor(); return page.locator('.day.preview').evaluateAll((l) => l.map((d) => d.dataset.day)) }
const statusOf = async (id) => (await db.query('select status from swaps where id = $1', [id])).rows[0].status

test('an offer opens on the calendar from My requests: days outlined, both sides spelled out, and it is answered there, not on My requests (#75)', async () => {
  await confirmDays({ '2027-03-06': 'JG', '2027-03-13': 'SC' }); const id = await offerAs('JG', 'SC', ['2027-03-06'], ['2027-03-13'], 'My sister visits')
  const sc = await signIn('SC'); await tab(sc, 'My requests'); await see(sc, 'JG offers you a trade'); await see(sc, 'You take Sat Mar 6. JG takes Sat Mar 13.')
  for (const gone of ['Confirm trade', 'Confirm swap', 'Decline', 'Cancel']) assert.equal(await button(sc, gone).count(), 0, `${gone} isn't on My requests`)
  await button(sc, 'Show trade with JG Sat Mar 6, Sat Mar 13 on the calendar').click()
  await deciding(sc).getByText('JG offered you a trade').waitFor(); assert.equal(await sc.innerText('h1'), 'March 2027')
  assert.deepEqual(await offerDays(sc), ['2027-03-06', '2027-03-13']); assert.match(await deciding(sc).innerText(), /You take Sat Mar 6\. JG takes Sat Mar 13\.[\s\S]*Sent [\s\S]*“My sister visits”/)
  assert.equal(await deciding(sc).locator('.other-month').count(), 0, 'both days are in March'); assert.equal(await sc.locator('.swap-box').count(), 0, 'nothing else to swap here meanwhile')
  await answerOffer(sc, 'Confirm trade'); await see(sc, 'Confirmed. You take Sat Mar 6. JG takes Sat Mar 13.')
  await callOn(sc, { 'Mar 6': 'SC', 'Mar 13': 'JG' }); assert.equal(await sc.locator('.day.preview').count(), 0); assert.equal(await statusOf(id), 'confirmed')
})

test('whoever made the offer can look at it on the calendar, and cancels it on My requests (#75)', async () => {
  await confirmDays({ '2027-03-06': 'JG' }); const id = await offerAs('JG', 'SC', ['2027-03-06'])
  const jg = await signIn('JG'); await openOffer(jg); await deciding(jg).getByText('You asked SC to take Sat Mar 6').waitFor(); assert.deepEqual(await offerDays(jg), ['2027-03-06'])
  await see(jg, 'Waiting for SC to confirm or decline. To take it back, cancel it on My requests.'); assert.equal(await deciding(jg).getByRole('button').count(), 0)
  await tab(jg, 'My requests'); await button(jg, 'Cancel').click(); await button(jg, 'Cancel').waitFor({ state: 'detached' }); assert.equal(await statusOf(id), 'cancelled')
})

test('a trade across two months opens at its first day, names the days in the other month, and goes there and back (#75)', async () => {
  await confirmDays({ '2027-04-14': 'JG', '2027-05-19': 'SC' }); await offerAs('JG', 'SC', ['2027-04-14'], ['2027-05-19'])
  const sc = await signIn('SC'); await openOffer(sc); assert.equal(await sc.innerText('h1'), 'April 2027'); assert.deepEqual(await offerDays(sc), ['2027-04-14'])
  await see(sc, 'Wed May 19 is in May, not on this page.'); await tour(sc, 'trade across two months, the first')
  await button(sc, 'Show May').click(); await see(sc, 'Wednesday, May 19'); assert.equal(await sc.innerText('h1'), 'May 2027'); assert.deepEqual(await offerDays(sc), ['2027-05-19'])
  await see(sc, 'Wed Apr 14 is in April, not on this page.'); await tour(sc, 'trade across two months, the second')
  await button(sc, 'Show April').click(); await see(sc, 'Wednesday, Apr 14'); await button(sc, 'Show May').click(); await see(sc, 'Wednesday, May 19')
  await answerOffer(sc, 'Confirm trade'); await callOn(sc, { 'May 19': 'JG' }); await month(sc, 'April 2027'); await callOn(sc, { 'Apr 14': 'SC' })
})

test("a day in the next month that's already on the page, in gray, is outlined there too (#75)", async () => {
  await confirmDays({ '2027-03-30': 'JG', '2027-04-01': 'SC' }); await offerAs('JG', 'SC', ['2027-03-30'], ['2027-04-01'])
  const sc = await signIn('SC'); await openOffer(sc); assert.deepEqual(await offerDays(sc), ['2027-03-30', '2027-04-01'])
  assert.match(await deciding(sc).locator('.other-month').innerText(), /Thu Apr 1 is in April\.\s+Show April/)
})

test('an offer whose days have all passed still opens from its link, says so, and can only be declined; one that partly passed is still listed (#75)', async () => {
  await confirmDays({ '2027-01-05': 'JG', '2027-01-12': 'SC', '2027-02-10': 'SC' })
  const gone = await offerAs('JG', 'SC', ['2027-01-05'], ['2027-01-12']); const partly = await offerAs('JG', 'SC', ['2027-01-05'], ['2027-02-10'])
  await itIs('2027-02-01'); const sc = await openApp('SC', 1360, `/#swap=${gone}`); await enterPassword(sc, 'SC'); await deciding(sc).waitFor(); await see(sc, '1 swap waiting for your answer') // only the one with a day still to come (#84)
  await openOffer(sc); assert.equal(await shows(sc).count(), 0); assert.equal(await sc.innerText('h1'), 'January 2027'); await see(sc, "Tue Jan 5 already passed, so this swap can't go through. Decline it."); assert.ok(await button(sc, 'Confirm trade').isDisabled())
  await sc.evaluate((l) => { window.location.hash = l }, `#swap=${gone}`); await see(sc, "Tue Jan 5, Tue Jan 12 already passed, so this swap can't go through. Decline it.")
  assert.deepEqual(await offerDays(sc), ['2027-01-05', '2027-01-12']); assert.ok(await button(sc, 'Confirm trade').isDisabled())
  await answerOffer(sc, 'Decline'); await see(sc, 'Declined. Nothing changed on the schedule.'); assert.deepEqual([await statusOf(gone), await statusOf(partly)], ['declined', 'proposed'])
})

test("a swap email's link opens its offer after signing in; one that was answered or cancelled says so (#75)", async () => {
  await confirmDays({ '2027-03-06': 'JG', '2027-03-13': 'SC', '2027-03-16': 'JG', '2027-03-17': 'JG' })
  const id = await offerAs('JG', 'SC', ['2027-03-06'], ['2027-03-13']); const link = async () => (await db.query("select body->>'link' as link from net.sent order by id desc limit 1")).rows[0].link
  assert.equal(await link(), `#swap=${id}`)
  const sc = await openApp('SC', 1360, `/${await link()}`); await sc.locator('input[type=password]').waitFor(); await enterPassword(sc, 'SC')
  await deciding(sc).getByText('JG offered you a trade').waitFor(); assert.equal(await sc.innerText('h1'), 'March 2027'); assert.equal(new URL(sc.url()).hash, '')

  // Someone who isn't in it (while the safety switch is on, MW gets every email) can look, and has nothing to press.
  const mw = await openApp('MW', 1360, `/#swap=${id}`); await enterPassword(mw, 'MW'); await deciding(mw).getByText('JG offered SC a trade').waitFor()
  await see(mw, 'SC takes Sat Mar 6. JG takes Sat Mar 13.'); await see(mw, 'Waiting for SC to confirm or decline.'); assert.equal(await deciding(mw).getByRole('button').count(), 0)

  await answerOffer(sc, 'Decline')
  await mw.evaluate((l) => { window.location.hash = l }, `#swap=${id}`); await refresh(mw)
  for (const [who, says] of [['SC', /^You declined this trade on .+\. Nothing changed on the schedule\.$/], ['JG', /^SC declined this trade on .+\. Nothing changed on the schedule\.$/]]) {
    const page = await openApp(who, 1360, `/#swap=${id}`); await enterPassword(page, who); assert.match(await page.locator('.linked-status').innerText(), says)
    assert.deepEqual(await offerDays(page), ['2027-03-06', '2027-03-13']); assert.equal(await deciding(page).getByRole('button').count(), 0); await see(page, 'The offer was:')
  }

  // Offered and then cancelled while SC's page is open: the link finds it, though the page hadn't loaded it yet.
  const next = await offerAs('JG', 'SC', ['2027-03-16']); await pages.SC.evaluate((l) => { window.location.hash = l }, `#swap=${next}`)
  await deciding(pages.SC).getByText('JG asked you to take Tue Mar 16').waitFor()
  await db.exec('begin'); await callAs(db, await userOf('JG'), 'cancel_swap', { p_id: next }); await db.exec('commit')
  await button(deciding(pages.SC), 'Confirm swap').click(); await outcome(pages.SC).getByText('This swap is no longer open.').waitFor() // the page is behind: refused, and it catches up
  await pages.SC.locator('.linked-status', { hasText: 'JG cancelled this offer on ' }).waitFor(); assert.equal(await button(pages.SC, 'Confirm swap').count(), 0)
  const yes = await offerAs('JG', 'SC', ['2027-03-17']); await db.exec('begin'); await callAs(db, await userOf('SC'), 'respond_swap', { p_id: yes, p_accept: true }); await db.exec('commit')
  await pages.JG.evaluate((l) => { window.location.hash = l }, `#swap=${yes}`); await pages.JG.locator('.linked-status', { hasText: 'SC confirmed this swap on ' }).waitFor()
})

test('looking at an offer and answering it with the keyboard alone (#75)', async () => {
  await confirmDays({ '2027-04-14': 'JG', '2027-05-19': 'SC' }); const id = await offerAs('JG', 'SC', ['2027-04-14'], ['2027-05-19'])
  const sc = await signIn('SC'); const focused = () => sc.evaluate(() => document.activeElement.innerText)
  const tabTo = async (name) => { for (let i = 0; i < 80; i++) { await sc.keyboard.press('Tab'); if ((await focused()).trim() === name) return } throw new Error(`Tab never reached ${name}`) }
  await myRequestsTab(sc).focus(); await sc.keyboard.press('Enter'); await tabTo('Show on calendar'); await sc.keyboard.press('Enter'); await deciding(sc).waitFor()
  await tabTo('Show May'); await sc.keyboard.press('Enter'); await see(sc, 'Wednesday, May 19')
  await sc.keyboard.press('Escape'); await sc.locator('.day-popup').waitFor({ state: 'detached' }); assert.equal(await sc.evaluate(() => document.activeElement.dataset.day), '2027-05-19'); await sc.locator('.day.preview').first().waitFor({ state: 'detached' }) // the outline goes just after the pop-up
  await myRequestsTab(sc).focus(); await sc.keyboard.press('Enter'); await tabTo('Show on calendar'); await sc.keyboard.press('Enter'); await deciding(sc).waitFor()
  await tabTo('Decline'); await sc.keyboard.press('Enter'); await outcome(sc).locator('.ok').waitFor(); await sc.waitForFunction(() => document.activeElement.innerText === 'Done'); await sc.keyboard.press('Enter')
  await sc.locator('.day-popup').waitFor({ state: 'detached' }); assert.equal(await statusOf(id), 'declined')
})

test('the answer to an offer shows on My requests for whoever made it, until Acknowledge or its last day has passed (#75) (phone)', async () => {
  await itIs('2026-12-24'); await confirmDays({ '2026-12-28': 'JG', '2026-12-30': 'SC', '2027-01-05': 'JG', '2027-01-06': 'JG' })
  const reply = async (id, yes) => { await db.exec('begin'); await callAs(db, await userOf('SC'), 'respond_swap', { p_id: id, p_accept: yes }); await db.exec('commit') }
  await reply(await offerAs('JG', 'SC', ['2026-12-28'], ['2026-12-30']), false); const yes = await offerAs('JG', 'SC', ['2027-01-05']); await reply(yes, true)
  const jg = await signIn('JG', PHONE); await jg.locator('.menu-btn .badge', { hasText: '2 to look at' }).waitFor(); await tab(jg, 'My requests') // both answers are news (#84)
  const no = line(jg, /SC declined it, .+ [AP]M SC would have taken Mon Dec 28, and you Wed Dec 30\./), took = line(jg, /Tue Jan 5.*SC confirmed it, .+ [AP]M/); const acks = (page) => button(page, 'Acknowledge')
  await no.waitFor(); await took.waitFor(); assert.equal(await button(jg, 'Cancel').count(), 0); assert.equal(await sideways(jg), 0); assert.deepEqual(await short(jg, '.main'), []); await tour(jg, 'answers on My requests')
  await tap(took.getByRole('button', { name: /^Show / })); await see(jg, 'SC confirmed this swap'); await tap(button(jg, 'Close')); await tab(jg, 'My requests')
  await tap(took.getByRole('button', { name: 'Acknowledge' })); await took.waitFor({ state: 'detached' }); assert.equal(await acks(jg).count(), 1, 'the other one stays')
  await refresh(jg); await tab(jg, 'My requests'); await no.waitFor(); assert.equal(await acks(jg).count(), 1); assert.equal(await statusOf(yes), 'confirmed')
  const sc = await signIn('SC', PHONE); await tab(sc, 'My requests'); await see(sc, 'Nothing is open right now.'); await openSettled(sc); assert.equal(await inHistory(sc).locator('.mine-line').count(), 2, "SC gave the answers, so for SC they're settled")
  // The trade's last day is Wed Dec 30: open that day, in History the next, without a click.
  for (const [today, count] of [['2026-12-30', 1], ['2026-12-31', 0]]) { await itIs(today); const later = await signIn('JG', PHONE); await tab(later, 'My requests'); await isOpen(later); assert.equal(await acks(later).count(), count, today); await openSettled(later); assert.equal(await inHistory(later).locator('.mine-line').count(), 2 - count) }
})

test('Esc closes a day the instant it opens, even before anything else has happened (#75, #88)', async () => {
  await confirmDays({ '2027-04-14': 'JG', '2027-05-19': 'SC' }); await offerAs('JG', 'SC', ['2027-04-14'], ['2027-05-19'])
  const sc = await signIn('SC'); await openOffer(sc)
  await sc.evaluate(() => { // as quick as a key can be: when the pop-up is in the page, and before the browser has drawn it
    new MutationObserver((_, watch) => {
      if (!document.querySelector('.day-popup[aria-label="Wednesday, May 19"]')) return
      watch.disconnect(); window.pressed = true; document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    }).observe(document.body, { childList: true })
  })
  await button(sc, 'Show May').click(); await sc.waitForFunction(() => window.pressed); await sc.locator('.day-popup').waitFor({ state: 'detached' })
})

test('the days a pop-up is about are outlined the instant it opens: building a month, a request, a swap offer and vacation days (#32, #44, #54, #75)', async () => {
  await itIs('2027-01-15'); await confirmDays({ '2027-04-14': 'JG', '2027-05-19': 'PC' }); await offerAs('JG', 'PC', ['2027-04-14'], ['2027-05-19'])
  await askAs('JG', 'call', '2027-04-20'); await onVacation('TC', ['2027-04-07'], 'PD')
  // How many are outlined when `what` is first in the page, before the browser has drawn it.
  const outlined = async (page, what, open) => {
    await page.evaluate((w) => {
      window.outlined = null
      new MutationObserver((_, watch) => { if (document.querySelector(w)) { watch.disconnect(); window.outlined = document.querySelectorAll('.day.preview').length } }).observe(document.body, { childList: true, subtree: true })
    }, what)
    await open(); return (await page.waitForFunction(() => window.outlined !== null && [window.outlined])).evaluate(([n]) => n)
  }
  const pc = await signIn('PC')
  assert.ok(await outlined(pc, '.day-popup .decide', () => openOffer(pc)) > 0, 'a swap offer'); await closePopup(pc)
  await month(pc, 'April 2027'); assert.equal(await outlined(pc, '.day-popup .decide', () => pill(pc, 'Apr 20', 'JG call').click()), 1, 'a request to decide'); await closePopup(pc)
  await day(pc, 'Apr 7').locator('.dn').click(); assert.equal(await outlined(pc, '.day-popup .day-choices', () => pc.getByRole('button', { name: "Take back days of TC's vacation" }).click()), 1, 'vacation days'); await closePopup(pc)
  await month(pc, 'February 2027'); await build(pc, 'February 2027'); assert.equal(await outlined(pc, '.day-popup', () => cell(pc, '2027-02-26').locator('.dn').click()), 5, 'building a month')
})

test('a pop-up can be dragged off a day it covers: an offer, a request to decide, and a plain day (#75)', async () => {
  await confirmDays({ '2027-03-01': 'JG', '2027-03-03': 'SC' }); const id = await offerAs('JG', 'SC', ['2027-03-01'], ['2027-03-03']); await askAs('JG', 'no_call', '2027-03-09')
  // Onto the counts, off the calendar's first five columns. It covers `hidden` before, and not after.
  const uncover = async (page, hidden, what) => {
    const other = await cell(page, hidden).boundingBox(); assert.ok(overlap(await popupBox(page), other), `${what}: covers ${hidden} at first`)
    await drag(page, 1200, 120); assert.ok(!overlap(await popupBox(page), other), `${what}: and not once it's dragged`)
    assert.equal(await page.evaluate(() => String(getSelection())), '', `${what}: dragging selects no text`)
  }
  const sc = await signIn('SC'); await openOffer(sc); await uncover(sc, '2027-03-03', 'an offer'); await tour(sc, 'offer dragged off its other day')
  assert.deepEqual(await offerDays(sc), ['2027-03-01', '2027-03-03'], 'still outlined'); assert.equal(await statusOf(id), 'proposed', 'dragging answers nothing')
  const put = await popupBox(sc); await answerOffer(sc, 'Confirm trade'); assert.ok(Math.abs((await popupBox(sc)).x - put.x) < 2, 'the answer shows where it was put'); await callOn(sc, { 'Mar 1': 'SC', 'Mar 3': 'JG' })
  await closePopup(sc); await cell(sc, '2027-03-01').locator('.dn').click(); await uncover(sc, '2027-03-03', 'a plain day, beside itself again')
  const pd = await signIn('PD'); await month(pd, 'March 2027'); await pill(pd, 'Mar 9', 'JG no call').click(); await deciding(pd).waitFor(); await uncover(pd, '2027-03-10', 'a request to decide')
})

test('an offer on a phone, at 390 and 360 px: it fits, the day stays in view, and the buttons are big enough for a thumb (#75) (phone)', async () => {
  await confirmDays({ '2027-04-14': 'JG', '2027-05-19': 'SC', '2027-04-21': 'JG' }); const ids = [await offerAs('JG', 'SC', ['2027-04-21'], ['2027-05-19'], 'A long note, to see that it wraps and does not push anything off the side of a small screen'), await offerAs('JG', 'SC', ['2027-04-14'], ['2027-05-19'])]
  for (const [width, first] of [[PHONE, '2027-04-14'], [SMALL, '2027-04-21']]) { // the soonest day is on top (#84), and each one is declined
    const sc = await signIn('SC', width); await tab(sc, 'My requests'); await shows(sc).first().waitFor(); assert.equal(await sideways(sc), 0); assert.deepEqual(await short(sc, '.main'), []); await tour(sc, `phone ${width} offer on My requests`)
    await openOffer(sc); const { sheet, day: box } = await onScreen(sc); assert.ok(box.top >= 0 && box.bottom <= sheet.top, `the day shows above it (day ${box.top}–${box.bottom}, sheet from ${sheet.top})`)
    assert.deepEqual(await offerDays(sc), [first]); await fits(sc, `the offer at ${width}`); assert.deepEqual(await short(sc, '.day-popup'), []); await tour(sc, `phone ${width} offer on the calendar`)
    await tap(button(sc, 'Show May')); await see(sc, 'Wednesday, May 19'); await onScreen(sc); assert.deepEqual(await offerDays(sc), ['2027-05-19']); await fits(sc, `the other month at ${width}`); await tour(sc, `phone ${width} offer in the other month`)
    await answerOffer(sc, 'Decline'); await tap(button(sc, 'Done')); await sc.locator('.day-popup').waitFor({ state: 'detached' }); assert.equal(await sideways(sc), 0)
  }
  assert.deepEqual(await Promise.all(ids.map(statusOf)), ['declined', 'declined'])
})

test('a draft is there again right after Stop building, leaving the page, or opening an offer, and the next click adds to it (#75)', async () => {
  await confirmDays({ '2027-02-10': 'JG' }); await offerAs('JG', 'PC', ['2027-02-10'])
  const inDraft = async () => Object.keys((await db.query('select days from month_drafts')).rows[0]?.days ?? {}).sort()
  const pc = await signIn('PC'); await build(pc, 'February 2027'); const has = async (d, who) => assert.match(await cell(pc, d).innerText(), new RegExp(who), `${d} after coming back`)
  await put(pc, '2027-02-02', 'TC'); await see(pc, 'Draft saved.')
  await button(pc, 'Stop building').click(); await button(pc, 'Continue building February').click(); await has('2027-02-02', 'TC'); await put(pc, '2027-02-03', 'MW'); await see(pc, 'Draft saved.')
  await tab(pc, 'Counts')
  const first = await pc.evaluate(async () => { [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Calendar').click(); await Promise.resolve(); return document.querySelector('[data-day="2027-02-03"]')?.innerText })
  assert.match(first ?? '', /MW/, 'there as soon as the page is, not an instant later')
  await has('2027-02-03', 'MW'); await put(pc, '2027-02-23', 'TC'); await see(pc, 'Draft saved.')
  await openOffer(pc); await closePopup(pc); await button(pc, 'Continue building February').click(); await has('2027-02-23', 'TC'); await put(pc, '2027-02-16', 'MW'); await see(pc, 'Draft saved.')
  assert.deepEqual(await inDraft(), ['2027-02-02', '2027-02-03', '2027-02-16', '2027-02-23'])
  // Another computer's clicks still come in with the next load. An empty draft is no draft.
  await db.query("update month_drafts set days = days - '2027-02-16'"); await refresh(pc); await month(pc, 'February 2027'); await button(pc, 'Continue building February').click(); assert.match(await cell(pc, '2027-02-16').innerText(), /Open/)
  await button(pc, 'Start over').click(); await pc.locator('.confirm').getByRole('button', { name: 'Start over', exact: true }).click(); await button(pc, 'Stop building').click(); await button(pc, 'Build February').waitFor()
})

test('opening an offer while building a month shows the real schedule: building stops, and the draft is kept (#75)', async () => {
  await confirmDays({ '2027-02-10': 'JG' }); await offerAs('JG', 'PC', ['2027-02-10'])
  const pc = await signIn('PC'); await build(pc, 'February 2027'); await put(pc, '2027-02-02', 'TC'); await see(pc, 'Draft saved.')
  await openOffer(pc); await deciding(pc).getByText('JG asked you to take Wed Feb 10').waitFor(); assert.equal(await pc.locator('.build-bar').count(), 0); await callOn(pc, { 'Feb 10': 'JG' }); assert.doesNotMatch(await cell(pc, '2027-02-02').innerText(), /TC/)
  await answerOffer(pc, 'Confirm swap'); await button(pc, 'Done').click(); await build(pc, 'February 2027'); assert.match(await cell(pc, '2027-02-02').innerText(), /TC/)
})

test("the practice copy: JG offers SC a trade, SC declines, and Emails has both, by itself while it's open (#75)", async () => {
  await confirmDays({ '2027-03-06': 'JG', '2027-03-13': 'SC' })
  process.env.VITE_PRACTICE = '1'
  const practice = await createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } })
  delete process.env.VITE_PRACTICE
  await practice.listen()
  const testSite = address; address = `http://127.0.0.1:${practice.httpServer.address().port}`
  try {
    const emails = (page) => page.getByRole('region', { name: 'Emails the app would have sent' }); const heads = (page) => emails(page).locator('.email-head').allInnerTexts()
    const sc = await openApp('SC'); await button(sc, 'SC').click(); await sc.waitForSelector('.topbar'); await button(sc, 'Emails').click(); await see(sc, 'No emails yet.')
    const jg = await openApp('JG'); await button(jg, 'JG').click(); await jg.waitForSelector('.topbar')
    await month(jg, 'March 2027'); await day(jg, 'Mar 6').click(); await jg.selectOption('.swap-box select', { label: 'SC' }); await jg.getByLabel("Trade for one of SC's days").check()
    await swapBox(jg).getByLabel('Sat Mar 13').check(); await button(jg, 'Offer SC this trade').click(); await see(jg, 'Trade offered to SC.')

    await emails(sc).getByText('Call schedule: JG offers you a trade: Sat Mar 6 for your Sat Mar 13').waitFor() // nobody pressed anything
    await emails(sc).getByRole('link', { name: 'Open it on the calendar' }).click(); await deciding(sc).getByText('JG offered you a trade').waitFor(); await answerOffer(sc, 'Decline')
    await button(sc, 'Done').click(); await button(sc, 'Emails').click(); await emails(sc).locator('.email').nth(1).waitFor()
    const [second, first] = await heads(sc); assert.equal(await emails(sc).locator('.email').count(), 2)
    assert.match(first, /To\s+sc@test\s+Subject\s+Call schedule: JG offers you a trade: Sat Mar 6 for your Sat Mar 13/); assert.match(second, /To\s+jg@test\s+Subject\s+Call schedule: SC declined your swap/)
    await tour(sc, 'practice outbox after a declined trade')
    await button(jg, 'Done').click(); await button(jg, 'Emails').click(); await emails(jg).locator('.email').nth(1).waitFor(); await emails(jg).getByRole('link', { name: 'Open it on the calendar' }).first().click()
    await jg.locator('.linked-status', { hasText: 'SC declined this trade on ' }).waitFor()
  } finally { address = testSite; await practice.close() }
})

// ---------- Emails (#6) ----------
const userOf = async (who) => (await db.query('select auth_user_id from people where initials = $1', [who])).rows[0].auth_user_id
const snapEmail = async (page, name) => { mkdirSync(TOUR, { recursive: true }); await page.screenshot({ path: `${TOUR}email - ${name}.png`, fullPage: true, animations: 'disabled' }) }

test("an email's link opens its request after signing in, and a link to one already decided says who decided it (#6)", async () => {
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 20').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const { rows: mails } = await db.query("select body->>'to' as to, body->>'link' as link from net.sent order by id")
  assert.deepEqual(mails.map((m) => m.to), ['mw@test', 'pc@test', 'pd@test'])
  const link = mails[1].link; assert.match(link, /^#request=[0-9a-f-]{36}$/)

  const pd = await openApp('PD', 1360, `/${link}`); await snapEmail(pd, 'link before signing in'); await enterPassword(pd, 'PD')
  await deciding(pd).waitFor(); assert.equal(await pd.innerText('h1'), 'April 2027'); await see(pd, 'JG · call')
  await snapEmail(pd, 'link after signing in')
  await button(deciding(pd), 'Approve').click(); await outcome(pd).locator('.ok').waitFor()

  // PC's email had the same link. PD got there first, and PC can't overrule, so PC sees who decided it.
  const pc = await openApp('PC', 1360, `/${link}`); await enterPassword(pc, 'PC')
  await see(pc, "JG's call request was approved by PD on "); assert.equal(await deciding(pc).count(), 0)
  await snapEmail(pc, 'link to a request already decided')
})

test('a link to a request that was taken back says so (#6)', async () => {
  const jgUser = await userOf('JG'); await db.exec('begin')
  const id = await callAs(db, jgUser, 'submit_request', { p_type: 'call', p_start: '2027-04-20' })
  await callAs(db, jgUser, 'withdraw_request', { p_id: id }); await db.exec('commit')
  const pc = await openApp('PC', 1360, `/#request=${id}`); await enterPassword(pc, 'PC')
  await see(pc, "JG's call request was withdrawn, so there's nothing to decide.")
})

test('Settings: the email choices for everyone and for schedulers, and the reply checkbox with the address it shares (#6)', async () => {
  const jg = await signIn('JG'); await tab(jg, 'Settings')
  for (const label of ['When one of my requests is approved or denied, or a decision on it changes', "Swaps I'm part of", 'Let people reply to my emails']) {
    assert.ok(await jg.getByLabel(label).isChecked(), label)
  }
  assert.equal(await jg.getByLabel('New account requests').count(), 0, 'scheduler choices are for schedulers')
  assert.equal(await jg.getByText(/once email sending is set up/).count(), 0)
  await see(jg, 'Replies go to jg@test.')
  await jg.getByLabel('Let people reply to my emails').uncheck(); await see(jg, 'Saved.')
  await see(jg, "hitting Reply goes nowhere, and your address isn't shared")
  assert.deepEqual((await db.query("select notify from people where initials = 'JG'")).rows[0].notify, { replies: false })
  await refresh(jg); await tab(jg, 'Settings'); assert.equal(await jg.getByLabel('Let people reply to my emails').isChecked(), false)

  const pc = await signIn('PC'); await tab(pc, 'Settings')
  for (const label of ['Each new request waiting for me', 'When someone asks to withdraw an approved request', 'Swaps between other people, once confirmed', 'New account requests']) {
    assert.ok(await pc.getByLabel(label).isChecked(), label)
  }
  await see(pc, 'Emails go to pc@test.'); await snapEmail(pc, 'settings')
})

test("the practice copy's Emails button shows every email the app would have sent, and its links work (#6)", async () => {
  process.env.VITE_PRACTICE = '1'
  const practice = await createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } })
  delete process.env.VITE_PRACTICE
  await practice.listen()
  const testSite = address; address = `http://127.0.0.1:${practice.httpServer.address().port}`
  try {
    const jg = await openApp('JG'); await button(jg, 'JG').click(); await jg.waitForSelector('.topbar')
    await month(jg, 'April 2027'); await day(jg, 'Apr 20').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
    await button(jg, 'Emails').click()
    const outbox = jg.getByRole('region', { name: 'Emails the app would have sent' })
    await outbox.getByText('Call schedule: JG asks for call Tue Apr 20').first().waitFor()
    assert.equal(await outbox.locator('.email').count(), 3)
    assert.match(await outbox.locator('.email').first().innerText(), /To\s+pd@test[\s\S]*Reply-To\s+jg@test[\s\S]*JG asks for call: Tue Apr 20\.[\s\S]*Fits the rules\.[\s\S]*Open it on the calendar[\s\S]*Reply to this email to reach JG\./)
    await snapEmail(jg, 'practice outbox')

    const pc = await openApp('PC'); await button(pc, 'PC').click(); await pc.waitForSelector('.topbar')
    await button(pc, 'Emails').click()
    await pc.locator('.email', { hasText: 'To\npc@test' }).or(pc.locator('.email').nth(1)).first().getByRole('link', { name: 'Open it on the calendar' }).click()
    await deciding(pc).waitFor(); await see(pc, 'JG · call')
  } finally { address = testSite; await practice.close() }
})

// ---------- The calendar feed for phones (#10) ----------
const linkCard = (page) => page.getByRole('region', { name: 'Calendar on your phone' })
const linkIn = (page) => linkCard(page).getByLabel('Your calendar link').inputValue()
const NOTICE = 'This calendar link was turned off. Get a new one in Settings.'
// What a phone gets from a link: the words of each entry, from the real function.
const phoneGets = async (link) => { const res = await fetch(link); assert.equal(res.status, 200); return [...(await res.text()).matchAll(/SUMMARY:(.*)\r/g)].map((m) => m[1]) }

test('Settings: make your calendar link, copy it, and reset it, which asks first; the old link then shows only the notice (#10)', async () => {
  const jg = await openApp('JG'); const asked = []; jg.on('request', (r) => { if (/calendar/.test(r.url())) asked.push(r.url().split('/').pop()) })
  await jg.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { if (window.noCopying) throw new Error('no'); window.copied = t } } })); await jg.reload()
  await enterPassword(jg, 'JG'); await jg.waitForSelector('.topbar'); assert.deepEqual(asked.filter((a) => a === 'my_calendar_link'), [], 'only Settings asks for it')
  await tab(jg, 'Settings'); await button(jg, 'Make my link').waitFor(); await snapFeed(jg, 'no link yet')
  assert.equal((await db.query('select 1 from calendar_links')).rows.length, 0, 'looking makes nothing')
  await button(jg, 'Make my link').click(); await see(jg, 'Your link is ready.')
  const old = await linkIn(jg); assert.match(old, new RegExp(`^${supabase.url}/functions/v1/calendar/[0-9a-f]{64}\\.ics$`))
  await button(jg, 'Copy').click(); await see(jg, 'Copied.'); assert.equal(await jg.evaluate(() => window.copied), old)
  await jg.evaluate(() => { window.noCopying = true }); await button(jg, 'Copy').click(); await see(jg, "This browser won't copy it for you"); assert.equal(await jg.evaluate(() => { const b = document.activeElement; return b.value.slice(b.selectionStart, b.selectionEnd) }), old)
  await see(jg, 'Changes can take a day or more to show. For the next two days, trust the Call Schedule.')
  for (const app of ['iPhone', 'Google Calendar', 'Outlook']) await jg.getByText(`Add it to ${app}`).click()
  await see(jg, 'Add Subscription Calendar'); await see(jg, 'From URL'); await see(jg, 'turn on Sync'); await see(jg, 'Subscribe from web'); await snapFeed(jg, 'link and steps')
  const days = await phoneGets(old); assert.ok(days.length > 0 && days.every((d) => d === 'On call'))

  await button(jg, 'Reset my link').click(); await button(jg, 'Keep it').click(); assert.equal(await linkIn(jg), old)
  await button(jg, 'Reset my link').click(); await see(jg, 'The old one stops showing your days'); await snapFeed(jg, 'reset asks first')
  await button(jg, 'Reset it').click(); await see(jg, 'This is your new link.')
  const now = await linkIn(jg); assert.notEqual(now, old); assert.deepEqual(await phoneGets(old), [NOTICE]); assert.deepEqual(await phoneGets(now), days)
  await refresh(jg); await tab(jg, 'Settings'); await linkCard(jg).getByLabel('Your calendar link').waitFor(); assert.equal(await linkIn(jg), now, 'and it is still there next time')
})
const snapFeed = async (page, name) => { mkdirSync(TOUR, { recursive: true }); await page.screenshot({ path: `${TOUR}calendar feed - ${name}.png`, fullPage: true, animations: 'disabled' }) }

test("someone whose last day has passed sees that their calendar link is off, and can't make one (#10)", async () => {
  await db.exec("update people set active_to = '2026-12-15' where initials = 'TC'; update people set active_to = '2026-12-16' where initials = 'SC'")
  const tc = await signIn('TC'); await tab(tc, 'Settings'); await see(tc, 'Your last day on the schedule was Tue Dec 15, so your calendar link is off.'); assert.equal(await button(tc, 'Make my link').count(), 0)
  const sc = await signIn('SC'); await tab(sc, 'Settings'); await button(sc, 'Make my link').click(); await see(sc, 'Your link is ready.')
})

test('the calendar link on a phone: make it, copy it and reset it at 390 and 360 px (#10) (phone)', async () => {
  for (const [who, width] of [['JG', PHONE], ['SC', SMALL]]) {
    const page = await signIn(who, width); await tab(page, 'Settings'); await tap(button(page, 'Make my link')); await see(page, 'Your link is ready.')
    for (const app of ['iPhone', 'Google Calendar', 'Outlook']) await tap(page.getByText(`Add it to ${app}`))
    const fits = async () => { assert.equal(await sideways(page), 0); assert.deepEqual(await short(page, '.main'), []); const card = await linkCard(page).boundingBox(); assert.ok(card.x >= 0 && card.x + card.width <= width) }
    await fits(); await snapFeed(page, `phone ${width}`)
    const old = await linkIn(page); await tap(button(page, 'Reset my link')); await see(page, 'Reset your link?'); await fits(); await snapFeed(page, `phone ${width} reset`)
    await tap(button(page, 'Reset it')); await see(page, 'This is your new link.'); assert.notEqual(await linkIn(page), old); assert.deepEqual(await phoneGets(old), [NOTICE])
  }
})

test("the practice copy's Phone calendar shows what each person's phone would get, and follows a change by itself (#10)", async () => {
  process.env.VITE_PRACTICE = '1'
  const practice = await createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } })
  delete process.env.VITE_PRACTICE
  await practice.listen()
  const testSite = address; address = `http://127.0.0.1:${practice.httpServer.address().port}`
  try {
    const jg = await openApp('JG'); await button(jg, 'JG').click(); await jg.waitForSelector('.topbar'); await tab(jg, 'Settings'); await button(jg, 'Make my link').click(); await see(jg, 'Your link is ready.'); const link = await linkIn(jg)
    await button(jg, 'Phone calendar').click(); const phone = (who) => jg.getByRole('region', { name: `${who}'s phone` })
    await phone('TC').waitFor(); assert.equal(await jg.locator('.phones section').count(), 6)
    await phone('SC').getByText('Fri Feb 12, 2027 On call').waitFor(); await phone('SC').getByText('No link yet.').waitFor(); assert.equal(await phone('JG').getByText('No link yet.').count(), 0)
    assert.deepEqual((await db.query('select secret from calendar_links')).rows.map((r) => link.includes(r.secret)), [true], 'looking makes no links')
    await month(jg, 'April 2027'); await day(jg, 'Apr 20').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
    await phone('JG').getByText('Tue Apr 20, 2027 Asked: call').waitFor(); assert.equal(await phone('SC').getByText('Apr 20').count(), 0) // nobody pressed anything
    await snapFeed(jg, 'practice')

    // A server started before an update doesn't know what the page asks for, and answers with an error. The page says so.
    const old = (r) => r.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"message":"relation \\"public.calendar\\" does not exist"}' })
    const says = jg.getByRole('alert').filter({ hasText: "The practice copy couldn't answer that." })
    await jg.route(/\/practice\//, old); await says.waitFor(); assert.equal(await jg.locator('.phones section').count(), 6, 'what was there stays')
    await button(jg, 'Phone calendar').click(); assert.equal(await says.count(), 0, 'closing it clears the message'); await refresh(jg)
    for (const name of ['Phone calendar', 'Emails', "Send the 10th's reminder"]) { await button(jg, name).click(); await says.waitFor(); await jg.locator('.topbar').waitFor() }
    await see(jg, 'run npm run practice again'); await snapFeed(jg, 'practice server too old')
    await jg.unroute(/\/practice\//, old); await button(jg, 'Phone calendar').click(); await phone('TC').waitFor(); assert.equal(await says.count(), 0)
  } finally { address = testSite; await practice.close() }
})

// ---------- Reminder emails (#7) ----------
test("the link in a reminder opens its month, after signing in and while the app is open; a bad one opens the current month (#7) (phone)", async () => {
  const jg = await openApp('JG', PHONE, '/#month=2027-02'); await enterPassword(jg, 'JG'); await jg.waitForSelector('.topbar')
  await see(jg, 'February 2027'); assert.equal(await jg.innerText('h1'), 'February 2027'); assert.equal(new URL(jg.url()).hash, '')
  await tap(day(jg, 'Feb 24').locator('.dn')); await button(jg, 'Close').waitFor()
  await jg.evaluate(() => { window.location.hash = '#month=2027-04' }); await see(jg, 'April 2027'); assert.equal(await jg.innerText('h1'), 'April 2027')
  assert.equal(await button(jg, 'Close').count(), 0, 'the day that was open closes')
  await tap(jg.locator('[aria-label="Next month"]')); assert.equal(await jg.innerText('h1'), 'May 2027', 'it moves on as usual')
  await tab(jg, 'Settings'); await jg.evaluate(() => { window.location.hash = '#month=2027-02' }); await see(jg, 'February 2027')
  const sc = await openApp('SC', PHONE, '/#month=2027-13'); await enterPassword(sc, 'SC'); await sc.waitForSelector('.topbar')
  assert.equal(await sc.innerText('h1'), 'December 2026')
})

test('Settings names the days the two reminders go out, and they follow the deadline (#7)', async () => {
  const pc = await signIn('PC'); await tab(pc, 'Settings')
  assert.ok(await pc.getByLabel("Reminder that next month's requests are due, five days before (the 10th)").isChecked())
  assert.ok(await pc.getByLabel('Round-up of everything still waiting, on the day requests are due (the 15th)').isChecked())
  await db.exec('update settings set request_deadline_day = 28'); await refresh(pc); await tab(pc, 'Settings')
  await pc.getByLabel(/five days before \(the 23rd\)/).waitFor(); await pc.getByLabel(/requests are due \(the 28th\)/).waitFor()
  await pc.getByLabel(/five days before/).uncheck(); await see(pc, 'Saved.')
  assert.deepEqual((await db.query("select notify from people where initials = 'PC'")).rows[0].notify, { reminder_10th: false })
})

test('the days Settings names are the days the job really sends on, whatever the deadline (#70)', async () => {
  // February's two emails: the first day the hourly job sends each one, with the deadline on this day of the month.
  const sentOn = async (deadlineDay) => {
    await db.exec('begin')
    try {
      await db.query('update settings set request_deadline_day = $1', [deadlineDay])
      const first = {}
      for (let t = Date.parse('2026-12-16'); t <= Date.parse('2027-01-31'); t += 864e5) {
        const today = new Date(t).toISOString().slice(0, 10)
        await db.query("select set_config('test.today', $1, true)", [today]); await db.query('select send_reminders(7)')
        for (const { kind } of (await db.query("select distinct kind from reminders_sent where month = '2027-02-01'")).rows) first[kind] ??= Number(today.slice(8))
      }
      return first
    } finally { await db.exec('rollback') }
  }
  const days = [15, 28, 3]
  const job = {}
  for (const d of days) job[d] = await sentOn(d)
  assert.deepEqual(job[3], { reminder_10th: 29, roundup_15th: 3 }, 'a deadline early in the month: the reminder is in December')
  await itIs('2027-01-02') // so Settings is about February too
  const pc = await signIn('PC')
  for (const d of days) {
    await db.query('update settings set request_deadline_day = $1', [d]); await refresh(pc); await tab(pc, 'Settings')
    const named = async (label) => Number((await pc.locator('label', { hasText: label }).innerText()).match(/\(the (\d+)(st|nd|rd|th)\)/)[1])
    assert.deepEqual({ reminder_10th: await named(/requests are due, five days before/), roundup_15th: await named(/on the day requests are due/) }, job[d], `deadline on day ${d}`)
  }
})

test('the practice copy sends either reminder on demand, every time, and its links work (#7)', async () => {
  process.env.VITE_PRACTICE = '1'
  const practice = await createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } })
  delete process.env.VITE_PRACTICE
  await practice.listen()
  const testSite = address; address = `http://127.0.0.1:${practice.httpServer.address().port}`
  try {
    await itIs('2026-12-23')
    const jgUser = await userOf('JG'); await db.exec('begin')
    for (const [p_type, p_start] of [['call', '2027-02-26'], ['no_call', '2027-02-09'], ['vacation', '2027-03-16']]) await callAs(db, jgUser, 'submit_request', { p_type, p_start })
    await db.exec('commit; delete from net.sent')
    const pc = await openApp('PC'); await button(pc, 'PC').click(); await pc.waitForSelector('.topbar')
    const outbox = pc.getByRole('region', { name: 'Emails the app would have sent' })
    const email = (who, text) => outbox.locator('.email', { hasText: `${who}@test` }).filter({ hasText: text })
    await button(pc, "Send the 10th's reminder").click(); await email('jg', 'February requests are due Fri Jan 15').waitFor()
    assert.equal(await outbox.locator('.email').count(), 6)
    assert.match(await email('jg', 'So far for February').innerText(), /So far for February:\s+1\. No call Tue Feb 9: waiting for a decision\s+2\. Call Mon Feb 22, /)
    await email('jg', 'So far for February').scrollIntoViewIfNeeded(); await snapEmail(pc, 'reminder on the 10th')
    await button(pc, "Send the 10th's reminder").click(); await outbox.locator('.email').nth(11).waitFor()
    await email('jg', 'So far for February').first().getByRole('link', { name: 'Open February on the calendar' }).click()
    await see(pc, 'February 2027'); assert.equal(await pc.innerText('h1'), 'February 2027'); assert.equal(await outbox.count(), 0)
    await button(pc, "Send the 15th's round-up").click(); await email('pd', '2 requests to decide for February, 1 for later').waitFor()
    await snapEmail(pc, 'round-up on the 15th')
    await email('pc', '2 requests to decide').getByRole('link', { name: 'Open it on the calendar' }).click()
    await deciding(pc).waitFor(); await see(pc, 'JG · no call')
  } finally { address = testSite; await practice.close() }
})

// ---------- The Rules page (#9) ----------
const whole = async (page, name, more) => { mkdirSync(TOUR, { recursive: true }); await page.screenshot({ path: `${TOUR}${name}.png`, fullPage: true, animations: 'disabled', ...more }) }
const focusedId = (page) => page.evaluate(() => document.activeElement?.id)
test('Rules: a call taker opens it from the menu; 13 rules, each with its example, linked both ways, by keyboard too (#9)', async () => {
  const jg = await signIn('JG'); await tab(jg, 'Rules')
  assert.equal(await jg.innerText('h1'), 'Rules')
  for (const [area, n] of [['Call and no call', 6], ['Vacation', 5], ['Everything', 2]]) assert.equal(await jg.getByRole('region', { name: area, exact: true }).locator('li').count(), n)
  assert.equal(await jg.locator('.example').count(), 13); assert.equal(await jg.locator('.ex-cal').count(), 13)
  await whole(jg, 'rules')
  await jg.getByRole('button', { name: 'See example of rule 8', exact: true }).focus(); await jg.keyboard.press('Enter')
  assert.equal(await focusedId(jg), 'example-weekends-off'); await jg.locator('#example-weekends-off').waitFor()
  assert.ok(await jg.locator('#example-weekends-off').evaluate((el) => { const { top, bottom } = el.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight }))
  await jg.keyboard.press('Tab'); await jg.keyboard.press('Enter'); assert.equal(await focusedId(jg), 'rule-weekends-off')
  const ex = jg.locator('.example', { has: jg.locator('#example-weekends-off') })
  assert.match(await ex.locator('[data-day="2027-04-09"]').innerText(), /AA no call/); assert.match(await ex.locator('[data-day="2027-04-16"]').innerText(), /AA vacation/)
})
test('the top of the page says who is a scheduler and who is the chair, and follows a change of roles (#88)', async () => {
  const says = async (page) => (await page.innerText('.whoami')).replace(/\s+/g, ' ')
  for (const [who, role] of [['PD', ' · chair'], ['PC', ' · scheduler'], ['MW', ' · scheduler'], ['TC', '']]) assert.equal(await says(await signIn(who)), `Signed in as ${who}${role} Sign out`)
  await db.exec("update user_roles set person_id = (select id from people where initials = 'TC') where role = 'vacation_scheduler'")
  await refresh(pages.TC); assert.equal(await says(pages.TC), 'Signed in as TC · chair Sign out'); await refresh(pages.PD); assert.equal(await says(pages.PD), 'Signed in as PD Sign out')
})
test('Rules on a phone: nothing scrolls sideways, every tag fits its day, and the links work (#9) (phone)', async () => {
  const jg = await signIn('JG', PHONE); await tab(jg, 'Rules'); await jg.locator('.example').first().waitFor()
  assert.equal(await sideways(jg), 0)
  assert.deepEqual(await jg.locator('.ex-cal td span:not(.sr)').evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent)), [])
  await whole(jg, 'rules phone')
  await tap(jg.getByRole('button', { name: 'See example of rule 13', exact: true })); assert.equal(await focusedId(jg), 'example-counts')
  await tap(button(jg, 'Back to rule 13')); assert.equal(await focusedId(jg), 'rule-counts')
})

// ---------- Screenshot tour (#53) ----------
// Not a check of the rules: pictures of the app in this browser, saved on every run to tests/screenshots/tour/<browser>/
// so it can be looked at before merging. On GitHub, each browser's are on the run's Summary page. In the iphone run
// they're an iPhone's screen: the calendar, the bottom sheet and the build bar.
// ---------- The month on paper (#12) ----------
const paper = (page) => page.locator('.paper')
const onPaper = (page, iso) => page.locator(`.paper-day[data-print="${iso}"]`)
const words = (locator) => locator.evaluate((el) => { // it's hidden, so innerText would run the words together
  const texts = [], walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) texts.push(walk.currentNode.data)
  return texts.join(' ').replace(/\s+/g, ' ').trim()
})
const boxText = (page, iso) => words(onPaper(page, iso))
const status = (page) => words(page.locator('.paper-status'))
// Every open day of a month, straight onto the schedule as confirmed days.
async function fillSchedule(monthIso) {
  for (const [d, id] of Object.entries(await fillMonth(db, monthIso))) await db.query("insert into assignments (day, person_id, source) values ($1, $2, 'confirmed')", [d, id])
  await db.query("update assignments set source = 'confirmed' where day in (select unnest(month_days($1)))", [monthIso])
}
// Approved time off, straight in: { '2027-05-20': { vacation: ['JG'], no_call: ['TC'] } }
async function timeOff(days) {
  for (const [d, kinds] of Object.entries(days)) for (const [reason, people] of Object.entries(kinds)) for (const who of people) {
    await db.query('insert into unavailable_days (person_id, day, reason) select id, $1, $2::unavailable_reason from people where initials = $3', [d, reason, who])
  }
}
// The page as paper: letter, sideways or upright, at 96 px to the inch. Everything inside runs with the print styles on.
// They're on before the size changes and off after it's back, or an upright sheet would be a phone's width for a moment (#11).
async function asPaper(page, job, [width, height] = [1056, 816]) {
  const was = page.viewportSize()
  await page.emulateMedia({ media: 'print' }); await page.setViewportSize({ width, height })
  try { return await job() } finally { await page.setViewportSize(was); await page.emulateMedia({ media: null }) }
}
// How many times each letter size is used in the real PDF, in points: { 34: 29, 14: 34 }. Chrome doesn't always use the print
// styles on paper that it uses on the screen, so asPaper can't show this.
async function pdfLetters(page) {
  const pdf = await page.pdf({ preferCSSPageSize: true }), sizes = {}
  for (let at = pdf.indexOf('stream\n'); at > -1; at = pdf.indexOf('stream\n', at + 1)) {
    let text = ''
    try { text = inflateSync(pdf.subarray(at + 7)).toString('latin1') } catch { continue } // a picture or a font
    for (const [, px] of text.matchAll(/([\d.]+) Tf/g)) { const pt = Math.round(px * 7.5) / 10; sizes[pt] = (sizes[pt] ?? 0) + 1 }
  }
  return sizes
}
// What's wrong with the paper on the screen: anything past the edge of its box or the sheet, or a date under the initials.
const misfits = (page) => page.evaluate(() => {
  const wrong = []
  const ink = (el) => { // where the letters are, not the space around them: capitals are about 0.73 of the type size
    const range = document.createRange(); range.selectNodeContents(el)
    const r = range.getBoundingClientRect(), half = parseFloat(getComputedStyle(el).fontSize) * 0.365, middle = (r.top + r.bottom) / 2
    return { left: r.left, right: r.right, top: middle - half, bottom: middle + half }
  }
  const sheet = document.querySelector('.paper').getBoundingClientRect()
  if (document.documentElement.scrollWidth > innerWidth || sheet.height > innerHeight || document.documentElement.scrollHeight > innerHeight) wrong.push(`more than a page: ${sheet.width} x ${sheet.height}`)
  for (const day of document.querySelectorAll('.paper-day')) {
    const box = day.getBoundingClientRect(), say = (what) => wrong.push(`${day.dataset.print} ${what}`)
    const parts = [...day.querySelectorAll('.paper-date, .paper-hol, .paper-who > *, .paper-pill')].map((el) => [el, ink(el)])
    for (const [el, r] of parts) if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom) say(`${el.textContent} is cut off`)
    for (const pill of day.querySelectorAll('.paper-pill')) {
      const p = pill.getBoundingClientRect(), r = ink(pill)
      if (r.left < p.left || r.right > p.right) say(`${pill.textContent} is wider than its pill`)
    }
    parts.forEach(([a, x], i) => parts.slice(i + 1).forEach(([b, y]) => {
      if (x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom) say(`${a.textContent} is on ${b.textContent}`)
    }))
  }
  return wrong
})
// Chrome can make the real PDF: how many pages, and each one's size in points (letter sideways is 792 by 612).
async function pdfPages(page, path) {
  const pdf = (await page.pdf({ preferCSSPageSize: true, ...(path && { path }) })).toString('latin1')
  return [...pdf.matchAll(/\/Type \/Page\b[^s][\s\S]*?\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => `${m[1]} x ${m[2]}`)
}
test('every month of 2027, and February 2026 with its four weeks, prints on one page with nothing cut off, sideways or upright, however crowded (#12)', async () => {
  const months = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, '0')}`)
  for (const m of months) await fillSchedule(`${m}-01`)
  // MW, the widest initials, on call with 2, 3, 4 and 5 people off, and with five off on every holiday, and one, two and three around them.
  const off = [['JG'], ['JG', 'PC'], ['JG', 'PC', 'PD'], ['JG', 'PC', 'PD', 'SC'], ['JG', 'PC', 'PD', 'SC', 'TC']]
  const holidays = (await db.query("select observed_date::text as d from holidays where observed_date >= '2027-01-01'")).rows.map((h) => h.d)
  const crowded = Object.fromEntries([...months.flatMap((m) => off.map((who, i) => [`${m}-${String(12 + i)}`, who])), ...holidays.map((d) => [d, off[4]])])
  await db.exec('delete from unavailable_days')
  for (const [d, who] of Object.entries(crowded)) await timeOff({ [d]: { no_call: who.slice(0, 2), vacation: who.slice(2) } })
  await confirmDays(Object.fromEntries(Object.keys(crowded).map((d) => [d, 'MW'])))

  const pc = await signIn('PC')
  const weeks = { '2026-02': 4 }
  for (const m of months) weeks[m] = ['2027-01', '2027-05', '2027-10'].includes(m) ? 6 : 5
  for (const [m, rows] of Object.entries(weeks)) {
    await month(pc, monthOf(`${m}-01`))
    assert.equal(await pc.locator('.paper-day').count(), rows * 7, `${m} has ${rows} weeks`)
    assert.equal(await status(pc), 'On call', m)
    for (const sheet of [[1056, 816], [816, 1056]]) await asPaper(pc, async () => assert.deepEqual(await misfits(pc), [], `${m} on ${sheet}`), sheet)
    if (BROWSER === 'chrome') assert.deepEqual(await pdfPages(pc), ['792 x 612'], `${m}: one page of letter paper, sideways`)
  }
  await month(pc, 'December 2027'); assert.match(await boxText(pc, '2027-12-31'), /^31 New Year's Day 2028 MW JG no call PC no call PD vac SC vac TC vac$/)
})

test('readable from a few feet away: the initials are a third of an inch tall in a six-week month and bigger in a five-week one, in color or in black and white (#12)', async () => {
  await fillSchedule('2027-05-01'); await fillSchedule('2027-06-01'); await timeOff({ '2027-05-12': { no_call: ['JG'], vacation: ['PD'] }, '2027-05-18': { vacation: ['JG'] } })
  const pc = await signIn('PC'); await month(pc, 'May 2027')
  const capital = (iso) => onPaper(pc, iso).locator('.paper-who').evaluate((el) => parseFloat(getComputedStyle(el).fontSize) * 0.73 / 96) // inches
  await asPaper(pc, async () => {
    for (const d of ['2027-05-11', '2027-05-18']) assert.ok(await capital(d) > 0.33, `${d}: ${await capital(d)} in`)
    // The shading prints without ticking "Background graphics", and tells the pills apart without color. So do their words.
    const look = (kind) => onPaper(pc, '2027-05-12').locator(`.paper-pill.${kind}`).evaluate((el) => { const c = getComputedStyle(el); return [c.printColorAdjust ?? c.webkitPrintColorAdjust, c.backgroundColor, c.borderTopStyle] })
    assert.deepEqual(await look('no_call'), ['exact', 'rgb(255, 255, 255)', 'solid']); assert.deepEqual(await look('vacation'), ['exact', 'rgb(230, 239, 250)', 'solid'])
  })
  if (BROWSER === 'chrome') assert.ok((await pdfLetters(pc))[34] > 24, `in the PDF too: ${JSON.stringify(await pdfLetters(pc))}`)
  const may = await asPaper(pc, () => capital('2027-05-11')); await month(pc, 'June 2027')
  assert.ok(await asPaper(pc, () => capital('2027-06-15')) > may * 1.15)
  if (BROWSER === 'chrome') assert.ok((await pdfLetters(pc))[40] > 24, `in the PDF too: ${JSON.stringify(await pdfLetters(pc))}`)
})

test("what's on the paper: who's on call, holidays and time off, each person in a pill of their own; nothing pending, and none of the app (#12)", async () => {
  const rpc = (who, name, args) => db.query('select auth_user_id from people where initials = $1', [who]).then(async ({ rows: [p] }) => { await db.exec('begin'); const r = await callAs(db, p.auth_user_id, name, args); await db.exec('commit'); return r })
  await onVacation('JG', ['2027-05-20', '2027-05-21'], 'PC'); await onVacation('PD', ['2027-05-20', '2027-05-21'], 'PC'); await onVacation('SC', ['2027-06-01', '2027-06-02'], 'PC')
  const noCall = await rpc('JG', 'submit_request', { p_type: 'no_call', p_start: '2027-05-12', p_end: '2027-05-12' }); await rpc('PC', 'decide_request', { p_id: noCall, p_approve: true })
  await rpc('SC', 'submit_request', { p_type: 'vacation', p_days: ['2027-05-14'] }) // waiting
  await rpc('PD', 'submit_request', { p_type: 'call', p_start: '2027-05-11', p_end: '2027-05-11' }) // waiting
  await rpc('JG', 'withdraw_request', { p_id: noCall }) // asked to give it back; still off until a scheduler releases it
  const jg = await signIn('JG'); await month(jg, 'May 2027')
  assert.equal(await status(jg), 'Not final: 6 of 29 days filled')
  assert.equal(await boxText(jg, '2027-05-12'), '12 Open JG no call'); assert.equal(await boxText(jg, '2027-05-20'), '20 Open JG vacation PD vacation')
  assert.equal(await boxText(jg, '2027-05-31'), '31 Memorial Day TC'); assert.equal(await boxText(jg, '2027-06-03'), '3 TC')
  assert.equal(await boxText(jg, '2027-05-14'), '14 Open', "SC's vacation is waiting"); assert.equal(await boxText(jg, '2027-05-11'), '11 Open', "PD's call request is waiting")
  assert.equal(await boxText(jg, '2027-05-22'), '22 Open', 'a weekend blocked by a vacation says nothing')
  assert.equal(await boxText(jg, '2027-04-25'), 'Apr 25'); assert.equal(await boxText(jg, '2027-06-01'), 'Jun 1', 'a day of the next month has no pills, and no Open')
  assert.equal(await onPaper(jg, '2027-06-05').count(), 1); assert.equal(await onPaper(jg, '2027-06-06').count(), 0)
  await month(jg, 'April 2027'); assert.equal(await jg.locator('.paper-day').last().getAttribute('data-print'), '2027-05-01', 'April stops at Sat May 1')
  await month(jg, 'July 2027'); assert.match(await boxText(jg, '2027-07-05'), /^5 Independence Day MW$/)

  // On the screen there's no paper; on paper there's no app, not even an open pop-up or days picked for vacation.
  await month(jg, 'May 2027'); await cell(jg, '2027-05-25').click(); await jg.locator('.day-popup').waitFor(); assert.ok(await paper(jg).isHidden())
  await asPaper(jg, async () => { assert.ok(await paper(jg).isVisible()); for (const app of ['#root', '.day-popup']) assert.ok(await jg.locator(app).isHidden(), app) })
  await button(jg, 'Request vacation').click(); await vacCard(jg).waitFor(); assert.equal(await boxText(jg, '2027-05-25'), '25 Open')
  if (BROWSER === 'chrome') assert.equal((await pdfPages(jg)).length, 1)
  assert.doesNotMatch(await words(jg.locator('.paper-cal')), /pending|127\.0\.0\.1|Deadline|close/i)
})

test('the Print button is for everyone, prints the time it was pressed, and Ctrl+P prints the same page; other pages print as before (#12)', async () => {
  const sc = await signIn('SC'); await month(sc, 'May 2027')
  await sc.evaluate(() => { window.printed = 0; window.print = () => { window.printed++; window.dispatchEvent(new Event('beforeprint')) } })
  const foot = () => words(sc.locator('.paper-foot'))
  assert.equal(await foot(), 'Printed Wed Dec 16, 2026, 12:00 PM')
  await sc.clock.setFixedTime(new Date(`${TODAY}T14:14:00`)); await button(sc, 'Print').click()
  assert.equal(await sc.evaluate(() => window.printed), 1); assert.equal(await foot(), 'Printed Wed Dec 16, 2026, 2:14 PM')
  await sc.clock.setFixedTime(new Date(`${TODAY}T15:30:00`)); await sc.evaluate(() => window.dispatchEvent(new Event('beforeprint'))) // what Ctrl+P does first
  assert.equal(await foot(), 'Printed Wed Dec 16, 2026, 3:30 PM')
  await tab(sc, 'Counts'); await sc.locator('.t').first().waitFor(); assert.equal(await paper(sc).count(), 0)
  assert.equal(await sc.evaluate(() => [...document.styleSheets].some((s) => { try { return [...s.cssRules].some((r) => r.cssText.startsWith('@page')) } catch { return false } })), false, 'nothing turns the Counts page sideways')
  await asPaper(sc, async () => assert.ok(await sc.locator('#root').isVisible()))
})

test("while building, your draft prints, marked DRAFT; everyone else's paper has the saved schedule (#12)", async () => {
  await fillSchedule('2027-01-01')
  const pc = await signIn('PC'); await build(pc, 'February 2027')
  assert.match(await status(pc), /^DRAFT \d+ of 28 days filled$/); assert.equal(await boxText(pc, '2027-03-04'), '4 Open', "built with February's last weekend")
  const before = Number((await status(pc)).match(/\d+/)[0])
  await put(pc, '2027-02-26', 'PC'); assert.equal(await status(pc), `DRAFT ${before + 5} of 28 days filled`); assert.equal(await boxText(pc, '2027-03-04'), '4 PC'); assert.equal(await boxText(pc, '2027-02-27'), '27 PC')
  await asPaper(pc, async () => assert.deepEqual(await misfits(pc), [])); assert.ok(await button(pc, 'Print').isVisible())

  const pd = await signIn('PD'); await month(pd, 'February 2027')
  assert.equal(await status(pd), `Not final: ${before} of 28 days filled`); assert.equal(await boxText(pd, '2027-02-27'), '27 Open'); assert.equal(await boxText(pd, '2027-03-04'), '4')
  await button(pc, 'Stop building').click(); assert.equal(await status(pc), `Not final: ${before} of 28 days filled`); assert.equal(await boxText(pc, '2027-02-27'), '27 Open')

  await finishDraft('PC', '2027-02-01'); await refresh(pc); await build(pc, 'February 2027'); assert.equal(await status(pc), 'DRAFT 28 of 28 days filled')
  await saveButton(pc).click(); await button(pc, 'Save and show everyone').click(); await see(pc, 'February 2027 is saved.')
  await pc.locator('.paper-status', { hasText: /^On call$/ }).waitFor({ state: 'attached' }) // the message comes a moment before the saved month loads
  assert.equal(await boxText(pc, '2027-02-27'), '27 PC')
  await month(pc, 'December 2026'); assert.equal(await status(pc), 'On call', '2026 is never "Not final"')
})

test('printing from a phone: the button is under the calendar, and the page fits a sheet either way up (#12) (phone)', async () => {
  await fillSchedule('2027-05-01'); await timeOff({ '2027-05-20': { vacation: ['JG', 'PD'], no_call: ['TC'] }, '2027-05-31': { no_call: ['JG', 'SC'] } })
  const pc = await signIn('PC', PHONE); await month(pc, 'May 2027')
  const print = await button(pc, 'Print').boundingBox(), cal = await pc.locator('.cal').boundingBox()
  assert.ok(print.height >= 44 && print.y >= cal.y + cal.height, JSON.stringify([print, cal])); assert.equal(await sideways(pc), 0)
  await pc.evaluate(() => { window.print = () => { window.printed = true } }); await tap(button(pc, 'Print')); assert.ok(await pc.evaluate(() => window.printed))
  await tap(cell(pc, '2027-05-25').locator('.dn')); await pc.locator('.day-popup').waitFor() // the sheet leaves room under the page, on the screen only
  for (const sheet of [[1056, 816], [816, 1056]]) await asPaper(pc, async () => {
    assert.deepEqual(await misfits(pc), []); assert.ok(await pc.locator('#root').isHidden())
    await pc.waitForTimeout(100); assert.equal(await pc.locator('.day-popup').evaluate((el) => el.style.left), '', "it doesn't move while it's off the paper, so it's still a sheet afterwards")
  }, sheet)
  assert.equal((await pc.locator('.day-popup').boundingBox()).x, 0)
  if (BROWSER === 'chrome') assert.equal((await pdfPages(pc)).length, 1)
})

test('pictures of the printed page, for the tour (#12)', async () => {
  const off = { '2027-05-12': { no_call: ['JG'] }, '2027-05-20': { no_call: ['TC'], vacation: ['JG', 'PD'] }, '2027-05-21': { vacation: ['JG', 'PD'] } }
  for (const d of ['2027-05-03', '2027-05-04', '2027-05-05']) off[d] = { vacation: ['TC'] }
  await timeOff(off); for (const m of ['2027-01-01', '2027-04-01', '2027-05-01']) await fillSchedule(m)
  const pc = await signIn('PC')
  const picture = async (name) => {
    await pc.evaluate(() => document.fonts.ready); await asPaper(pc, () => tour(pc, `paper ${name}`))
    if (BROWSER === 'chrome') await pdfPages(pc, `${TOUR}paper ${name}.pdf`)
  }
  await month(pc, 'April 2027'); await picture('April 2027'); await month(pc, 'May 2027'); await picture('May 2027'); await month(pc, 'June 2027'); await picture('June 2027, not final')
  await tour(pc, 'the Print button')
  await build(pc, 'February 2027'); await put(pc, '2027-02-05', 'MW'); await put(pc, '2027-02-19', 'PD'); await put(pc, '2027-02-09', 'JG'); await picture('February 2027, a draft')
})


// ---------- The history (#8) ----------
const doAs = async (who, fn, args) => { // one action, saved as the website would: the history goes by what was done together
  await new Promise((r) => setTimeout(r, 3)); await db.exec('begin')
  try { const got = await callAs(db, await userOf(who), fn, args); await db.exec('commit'); return got } catch (e) { await db.exec('rollback'); throw e }
}
const personOf = async (who) => (await db.query('select id from people where initials = $1', [who])).rows[0].id
const story = (page, title) => page.locator('.story', { has: page.getByRole('heading', { name: title, exact: true }) })
const titles = async (page) => { await page.locator('.story').first().waitFor(); return page.locator('.story h2').allInnerTexts() }
const stepsOf = (where) => where.locator('.steps li > div').allInnerTexts()
// JG and SC ask for the same weekend, PC decides both, TC takes JG's Saturday, and TC has a vacation the week before.
async function aprilStory() {
  const jg = await doAs('JG', 'submit_request', { p_type: 'call', p_start: '2027-04-23' }); const sc = await doAs('SC', 'submit_request', { p_type: 'call', p_start: '2027-04-23', p_note: 'Owed one' })
  await doAs('PC', 'decide_request', { p_id: jg, p_approve: true }); await doAs('PC', 'decide_request', { p_id: sc, p_approve: false, p_note: 'JG asked first' })
  const swap = await doAs('JG', 'propose_swap', { p_to: await personOf('TC'), p_give: ['2027-04-24'] }); await doAs('TC', 'respond_swap', { p_id: swap, p_accept: true })
  const tc = await doAs('TC', 'submit_request', { p_type: 'vacation', p_days: ['2027-04-12', '2027-04-13', '2027-04-14', '2027-04-15', '2027-04-16'], p_note: 'Family trip' }); await doAs('PD', 'decide_request', { p_id: tc, p_approve: true })
  await doAs('MW', 'submit_request', { p_type: 'no_call', p_start: '2027-03-09' })
}
const DAY_24 = ['JG asked for call', 'SC asked for call', "PC approved JG's call request", "PC denied SC's call request", 'JG asked TC to take Sat Apr 24', "TC confirmed JG's swap. Now TC has Sat Apr 24"]

test('History: a card for each request in the order people asked, who else asked for the same days, and one person or kind at a time (#8)', async () => {
  await aprilStory(); const tc = await signIn('TC'); await month(tc, 'April 2027'); await tab(tc, 'History')
  await see(tc, 'What happened to each request for April, in the order people asked.') // the month the calendar is on
  assert.deepEqual(await titles(tc), ['JG asked for call', 'SC asked for call', 'TC asked for vacation']); await tour(tc, 'history 1 April')
  const jg = story(tc, 'JG asked for call'); assert.deepEqual(await stepsOf(jg), ['JG asked', 'PC approved it', 'JG asked TC to take Sat Apr 24', "TC confirmed JG's swap. Now TC has Sat Apr 24"])
  assert.match(await jg.innerText(), /Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29[^]*Approved/); assert.match(await jg.locator('.heads-up').innerText(), /^SC asked for the same days on .+, after JG\. PC denied it\./)
  const people = tc.getByRole('group', { name: 'Person' })
  await button(people, 'SC').click(); assert.deepEqual(await titles(tc), ['SC asked for call']); assert.equal(await button(people, 'SC').getAttribute('aria-pressed'), 'true'); await tour(tc, 'history 2 only SC')
  await button(tc, "Show JG's request").click(); assert.equal((await titles(tc)).length, 3, "everyone's again, to show it"); await tc.waitForFunction(() => document.activeElement?.innerText === 'JG asked for call')
  await button(people, 'Mine').click(); assert.deepEqual(await titles(tc), ['TC asked for vacation']); await button(people, 'PD').click(); await see(tc, 'Nothing from PD for April 2027 yet.')
  await button(people, 'Everyone').click(); await tc.getByLabel('Kind').selectOption('Swaps'); assert.deepEqual(await titles(tc), ['JG asked for call']); assert.ok(!(await tc.getByLabel('Kind').innerText()).includes('Accounts'), 'accounts are for the schedulers')
  await tc.getByLabel('Kind').selectOption('Everything'); await button(tc, 'Previous month').click(); await story(tc, 'MW asked for no call').waitFor(); assert.match(await story(tc, 'MW asked for no call').innerText(), /Tue Mar 9[^]*Pending/)
})

test('History: every month at once, a loaded year, a saved month, and accounts for the schedulers (#8)', async () => {
  await aprilStory(); await itIs('2027-01-15'); await doAs('PC', 'save_month', { p_month: '2027-02-01', p_days: await fillMonth(db, '2027-02-01') })
  await db.query("insert into auth.users (email, raw_user_meta_data) values ('rb@private', '{\"initials\":\"RB\"}')")
  const pc = await signIn('PC'); await tab(pc, 'History'); await see(pc, 'What happened to each request for January')
  await story(pc, '2027 holiday sign-up').waitFor(); await button(pc, 'Next month').click(); const feb = story(pc, 'February 2027 schedule'); await feb.waitFor(); assert.match((await stepsOf(feb))[0], /^PC saved it: \d+ open days filled in/)
  await feb.getByText('Show the days').click(); await feb.locator('details li').first().waitFor(); assert.match(await feb.locator('details').innerText(), /TC Mon Feb 1/); await tour(pc, 'history 3 a saved month')
  await button(pc, 'Show all months').click(); await story(pc, '2026 schedule').waitFor(); assert.match(await pc.innerText('.history'), /Loaded into the app: 365 days/)
  await pc.getByLabel('Kind').selectOption('Accounts'); await story(pc, 'RB asked for an account').waitFor(); assert.doesNotMatch(await pc.innerText('.history'), /rb@private/)
  await pc.getByLabel('Kind').selectOption('Everything'); await button(pc, 'Back to February 2027').click(); await feb.waitFor()
})

test("a day's own history: closed until it's opened, every step oldest first, and a way to the History page (#8)", async () => {
  await aprilStory(); const sc = await signIn('SC'); await month(sc, 'April 2027'); await cell(sc, '2027-04-24').locator('.dn').click()
  const line = sc.getByRole('button', { name: 'History of this day' }); assert.equal(await line.getAttribute('aria-expanded'), 'false'); assert.equal(await sc.locator('.day-history .steps').count(), 0)
  await line.click(); await sc.locator('.day-history .steps').waitFor(); assert.deepEqual(await stepsOf(sc.locator('.day-history')), DAY_24); await tour(sc, 'history 4 a day')
  await button(sc, 'Open on the History page').click(); await story(sc, 'JG asked for call').waitFor(); assert.equal(await sc.locator('.history-month').innerText(), 'April 2027')
  await month(sc, 'April 2027'); await cell(sc, '2027-04-21').locator('.dn').click(); await sc.getByRole('button', { name: 'History of this day' }).click(); await see(sc, 'Nothing has happened to this day yet.')
})

test("notes are for the person and the schedulers: the page shows them, and the app never even gets anyone else's (#8)", async () => {
  await aprilStory(); const got = {}
  const open = async (who) => {
    const page = await openApp(who); got[who] = ''; page.on('response', async (r) => { if (/rest\/v1/.test(r.url())) got[who] += await r.text().catch(() => '') })
    await enterPassword(page, who); await page.waitForSelector('.topbar'); await month(page, 'April 2027'); await tab(page, 'History'); await titles(page); return page
  }
  const jg = await open('JG'); assert.doesNotMatch(await jg.innerText('.history'), /Owed one|JG asked first|Family trip/); assert.doesNotMatch(got.JG, /Owed one|JG asked first|Family trip/)
  const sc = await open('SC'); assert.match(await story(sc, 'SC asked for call').innerText(), /“Owed one”[^]*“JG asked first”/); assert.doesNotMatch(got.SC, /Family trip/)
  await tab(sc, 'My requests'); await see(sc, '“JG asked first”')
  const pc = await open('PC'); assert.match(await pc.innerText('.history'), /“Owed one”[^]*“Family trip”/)
})

test('History on a phone, at 390 and 360 px: it fits, the lists and buttons are big enough for a thumb, and a day keeps its sheet short (#8) (phone)', async () => {
  await aprilStory()
  for (const width of [PHONE, SMALL]) {
    const tc = await signIn('TC', width); await month(tc, 'April 2027'); await tab(tc, 'History'); assert.deepEqual(await titles(tc), ['JG asked for call', 'SC asked for call', 'TC asked for vacation'])
    assert.equal(await sideways(tc), 0, `${width}: no sideways scrolling`); assert.deepEqual(await short(tc, '.history'), []); await tour(tc, `history phone ${width} 1`)
    for (const s of await tc.locator('.history select').all()) assert.ok((await s.boundingBox()).height >= 43.5)
    await tc.getByLabel('Person').selectOption('SC'); assert.deepEqual(await titles(tc), ['SC asked for call']); await tap(button(tc, "Show JG's request")); await story(tc, 'JG asked for call').waitFor()
    await tab(tc, 'Calendar'); await tap(cell(tc, '2027-04-24').locator('.dn')); const closed = (await onScreen(tc)).sheet.height
    await tap(tc.getByRole('button', { name: 'History of this day' })); await tc.locator('.day-history .steps').waitFor(); assert.deepEqual(await stepsOf(tc.locator('.day-history')), DAY_24)
    const { sheet, day: box } = await onScreen(tc); assert.ok(sheet.height >= closed); assert.ok(box.top >= 0 && box.top < sheet.top, 'the day still shows above it'); assert.equal(await sideways(tc), 0); assert.deepEqual(await short(tc, '.day-history'), [])
    await tc.locator('.day-history').scrollIntoViewIfNeeded(); await tour(tc, `history phone ${width} 2 a day`)
  }
})

test('a screenshot tour of the app in this browser (#53) (phone)', async () => {
  const iphone = BROWSER === 'iphone'; let n = 0
  mkdirSync(TOUR, { recursive: true })
  const snap = (page, name, { whole = true } = {}) => page.screenshot({ path: `${TOUR}${++n} ${name}.png`, fullPage: whole, animations: 'disabled' })
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 24').click(); await button(jg, 'Request call').click(); await see(jg, 'Call request sent')
  const pc = await signIn('PC', iphone ? PHONE : undefined); await month(pc, 'April 2027')
  await snap(pc, 'calendar')
  if (!iphone) {
    await tap(cell(pc, '2027-04-20').locator('.dn')); await see(pc, 'Tuesday, Apr 20'); await onScreen(pc); await snap(pc, 'day pop-up', { whole: false })
    await tap(button(pc, 'Close')); await pc.locator('.day-popup').waitFor({ state: 'detached' })
  }
  await tap(pill(pc, 'Apr 24', 'JG call')); await deciding(pc).getByText('Fits the rules.').waitFor(); await onScreen(pc)
  await snap(pc, iphone ? 'bottom sheet with the approval card' : 'approval card on a red tag', { whole: false })
  await tap(button(pc, 'Close')); await pc.locator('.day-popup').waitFor({ state: 'detached' })
  await build(pc, 'April 2027'); await see(pc, 'Decide this request before you can save'); await snap(pc, 'build bar')
})

const snapPostCall = async (page, name) => { mkdirSync(TOUR, { recursive: true }); await page.screenshot({ path: `${TOUR}post-call - ${name}.png`, animations: 'disabled' }) }

test('post-call while building a month: greyed out with the Thursday, in the draft and across months, and Just this day too (#60)', async () => {
  await itIs('2027-01-15'); await confirmDays({ '2027-02-04': 'PD' })
  const pc = await signIn('PC'); await build(pc, 'February 2027')
  await cell(pc, '2027-02-05').locator('.dn').click()
  assert.ok(await pick(pc, 'PD').isDisabled()); await see(pc, "Can't: post-call Fri Feb 5 – Sun Feb 7: on call Thu Feb 4")
  assert.ok(await pick(pc, 'SC').isDisabled()); await see(pc, "Can't: on call Mon Feb 8, and Sun Feb 7 would make them post-call then; on call Fri Feb 12 – Mon Feb 15, and Thu Feb 11 would make them post-call then")
  await pc.locator('.day-popup .radios label', { hasText: /^ ?Just / }).click()
  assert.ok(await pick(pc, 'PD').isDisabled(), 'Just this day is no way around it'); await see(pc, "Can't: post-call: on call Thu Feb 4"); assert.ok(await pick(pc, 'SC').isEnabled(), 'SC is free on the Friday itself')
  await button(pc, 'Close').click()

  // The draft counts: TC's weekend of Feb 19 closes Mon Feb 22 (#62) and brings Thu Feb 25, which closes the weekend of Feb 26.
  await put(pc, '2027-02-19', 'TC'); await cell(pc, '2027-02-26').locator('.dn').click()
  assert.ok(await pick(pc, 'TC').isDisabled()); await see(pc, "Can't: post-call Mon Feb 22: on call Sun Feb 21; post-call Fri Feb 26 – Sun Feb 28: on call Thu Feb 25"); await button(pc, 'Close').click()
  // Give the Monday and the Thursday to someone else and the weekend opens.
  await put(pc, '2027-02-22', 'MW', { just: true }); await put(pc, '2027-02-25', 'JG', { just: true }); await put(pc, '2027-02-26', 'TC')
  await cell(pc, '2027-02-25').locator('.dn').click(); assert.ok(await pick(pc, 'TC').isDisabled(), 'and it works the other way round')
  await button(pc, 'Close').click()

  // Putting SC back on a Thursday SC had, after the draft gave SC the weekend.
  await put(pc, '2027-02-18', 'JG', { just: true }); await put(pc, '2027-02-20', 'SC', { just: true })
  await cell(pc, '2027-02-18').locator('.dn').click()
  assert.ok(await button(pc, 'Put SC back on Thu Feb 18').isDisabled()); await see(pc, "Can't put SC back: on call Sat Feb 20, and Thu Feb 18 would make them post-call then")
})

test('a draft that breaks the post-call rule says so and cannot be saved (#60)', async () => {
  await finishDraft('PC', '2027-04-01')
  await db.query("update month_drafts set days = days || jsonb_build_object('2027-04-15', id, '2027-04-17', id) from people where initials = 'JG'")
  const pc = await signIn('PC'); await build(pc, 'April 2027')
  await see(pc, 'Sat Apr 17: JG is post-call: on call Thu Apr 15'); assert.ok(await saveButton(pc).isDisabled())
})

test('post-call on any day while building: the day after and the day before, after a holiday, and across months (#62)', async () => {
  await itIs('2027-01-15'); await confirmDays({ '2027-01-29': 'JG', '2027-01-30': 'JG', '2027-01-31': 'JG', '2027-02-09': 'TC' })
  const pc = await signIn('PC'); await build(pc, 'February 2027')
  const cant = async (iso, who, why) => {
    await cell(pc, iso).locator('.dn').click(); assert.ok(await pick(pc, who).isDisabled(), `${who} ${iso}`); await see(pc, why); await button(pc, 'Close').click()
  }
  await cant('2027-02-10', 'TC', "Can't: post-call: on call Tue Feb 9")
  await cant('2027-02-16', 'SC', "Can't: post-call: on call Mon Feb 15") // SC signed up for Presidents' Day
  await cant('2027-02-01', 'JG', "Can't: post-call Mon Feb 1: on call Sun Jan 31") // built with January; the package's other days are fine
  // The draft counts, both ways round: once PD has Wednesday, Tuesday and Thursday are closed to PD.
  await put(pc, '2027-02-24', 'PD')
  await cant('2027-02-23', 'PD', "Can't: on call Wed Feb 24, and Tue Feb 23 would make them post-call then")
  await cell(pc, '2027-02-25').locator('.dn').click(); await pc.locator('.day-popup .radios label', { hasText: /^ ?Just / }).click()
  assert.ok(await pick(pc, 'PD').isDisabled(), 'Just this day is no way around it'); await see(pc, "Can't: post-call: on call Wed Feb 24")
})

test('two weekends in a row around Veterans Day: someone else takes the Monday first, then one click gives the rest (#62)', async () => {
  await confirmDays({ '2027-11-05': 'PD', '2027-11-06': 'PD', '2027-11-07': 'PD' })
  const pc = await signIn('PC'); await build(pc, 'November 2027')
  await cell(pc, '2027-11-12').locator('.dn').click()
  assert.ok(await pick(pc, 'PD').isDisabled()); await see(pc, "Can't: post-call Mon Nov 8: on call Sun Nov 7"); await snapPostCall(pc, 'building Nov 12, the Monday closed'); await button(pc, 'Close').click()
  await put(pc, '2027-11-08', 'JG', { just: true }); await cell(pc, '2027-11-12').locator('.dn').click()
  await see(pc, 'JG keeps Mon Nov 8 (in your draft).'); await pick(pc, 'PD').click(); await pc.locator('.day-popup').waitFor({ state: 'detached' })
  await cell(pc, '2027-11-18').locator('.dn').click(); await see(pc, 'your draft'); assert.match(await pc.innerText('.day-popup .facts'), /PD/)
})

test('post-call when asking: you can ask next to any call of yours, it says so, and the scheduler sees a note (#62)', async () => {
  await confirmDays({ '2027-04-13': 'JG', '2027-04-15': 'TC' })
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 14').click()
  await see(jg, "You're on call Tue Apr 13, so you're post-call Wed Apr 14. You can still ask for call, and the scheduler sees this too.")
  await snapPostCall(jg, 'asking the day after a call')
  await button(jg, 'Request call').click(); await see(jg, 'Call request sent')

  const pc = await signIn('PC'); await openFirst(pc)
  await see(pc, 'JG is on call Tue Apr 13, so JG is post-call Wed Apr 14')
  await button(deciding(pc), 'Approve').click(); await see(pc, 'Approved. JG is on call')

  const tc = await signIn('TC'); await month(tc, 'April 2027'); await day(tc, 'Apr 17').click()
  await see(tc, "You're on call Thu Apr 15, so you're post-call Fri Apr 16 – Sun Apr 18. You can still ask for call")
  assert.ok(await button(tc, 'Request call').isEnabled(), 'after a Thursday on its own too')
})

test('post-call in a swap: both are warned, it can still go through, and the day says who is post-call (#60)', async () => {
  await confirmDays({ '2027-04-15': 'JG', '2027-04-18': 'SC' })
  const sc = await signIn('SC'); await month(sc, 'April 2027'); await day(sc, 'Apr 18').click()
  await see(sc, 'JG (post-call: on call Thu Apr 15)')
  await sc.locator('.swap-box select').selectOption({ label: 'JG' })
  await see(sc, 'After this swap: JG is on call Thu Apr 15, so JG is post-call Fri Apr 16 – Sun Apr 18. You can still ask, and JG decides.')
  // Traded for that Thursday, JG has the Sunday and no Thursday, and SC the Thursday and no Sunday: nobody clashes.
  await sc.locator('.swap-box label', { hasText: "Trade for one of JG's days" }).click(); await sc.locator('.day-choices label', { hasText: 'Thu Apr 15' }).click()
  assert.equal(await sc.locator('.swap-box .heads-up').count(), 0, 'judged on how the schedule ends up')
  await sc.locator('.swap-box label', { hasText: 'Give it away' }).click()
  await button(sc, 'Ask JG to take it').click(); await see(sc, 'Asked JG to take Sun Apr 18.')
  const jg = await signIn('JG'); await openOffer(jg)
  await see(jg, "If you confirm: you're on call Thu Apr 15, so you're post-call Fri Apr 16 – Sun Apr 18.")
  await answerOffer(jg, 'Confirm swap')
  await month(jg, 'April 2027'); assert.match(await cell(jg, '2027-04-18').getAttribute('aria-label'), /on call JG/)
})

test('a weekday swap into back-to-back call: both are warned, and the day after any call says who is post-call (#62)', async () => {
  await confirmDays({ '2027-04-13': 'SC', '2027-04-14': 'JG', '2027-04-18': 'PD', '2027-02-15': 'SC' })
  const jg = await signIn('JG'); await month(jg, 'April 2027'); await day(jg, 'Apr 14').click()
  await see(jg, 'SC (post-call: on call Tue Apr 13)')
  await jg.locator('.swap-box select').selectOption({ label: 'SC' })
  await see(jg, 'After this swap: SC is on call Tue Apr 13, so SC is post-call Wed Apr 14. You can still ask, and SC decides.')
  await button(jg, 'Ask SC to take it').click(); await see(jg, 'Asked SC to take Wed Apr 14.'); await button(jg, 'Close').click()
  await day(jg, 'Apr 19').click(); await see(jg, 'PD (post-call: on call Sun Apr 18)'); await button(jg, 'Close').click()
  await month(jg, 'February 2027'); await day(jg, 'Feb 16').click(); await see(jg, 'SC (post-call: on call Mon Feb 15)')
  const sc = await signIn('SC'); await openOffer(sc)
  await see(sc, "If you confirm: you're on call Tue Apr 13, so you're post-call Wed Apr 14.")
})

// ---------- My requests: the number, Current and History (#84) ----------
const line = (page, text) => page.locator('.mine-line', { hasText: text })
const inCurrent = (page) => page.locator('section[aria-labelledby="mine-current"]')
const inHistory = (page) => page.getByRole('region', { name: 'History', exact: true })
const fold = (page) => inHistory(page).getByRole('button', { name: 'History', exact: true })
// Its lines, top to bottom. The days have a row each on a computer, and commas on a phone.
const said = async (where) => (await where.locator('.mine-line').evaluateAll((l) => l.map((x) => `${x.querySelector('.line-days').textContent} ${x.querySelector('.line-body').innerText}`))).map(plain)
const isOpen = (page) => inCurrent(page).locator('.mine-line, p').first().waitFor()
async function openSettled(page) { if (await fold(page).getAttribute('aria-expanded') === 'false') await tap(fold(page)); await inHistory(page).getByText('See every step on the History page').waitFor(); await inHistory(page).getByText('Loading…').waitFor({ state: 'detached' }) }
const mineSays = async (page) => { await openMenu(page); return plain(await myRequestsTab(page).innerText()) }
const mineIs = async (page, says) => { await openMenu(page); await myRequestsTab(page).filter({ hasText: says }).waitFor() } // it catches up a moment later
const menuSays = async (page, n) => { await page.locator('.menu-btn .badge', { hasText: new RegExp(`^${n} to look at$`) }).waitFor() }
// A minute later, on a page that's open: it asks for everything again, as it does once a minute.
const aMinuteLater = async (page, then = () => page.waitForResponse(/rpc\/my_page/)) => {
  const next = new Date(await page.evaluate(() => Date.now()) + 61_000); await page.clock.setFixedTime(next)
  const loaded = then(); await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await loaded
}
const asks = (who, type, start, end) => doAs(who, 'submit_request', { p_type: type, p_start: start, ...(end && { p_end: end }) })
const decides = (who, id, yes, note) => doAs(who, 'decide_request', { p_id: id, p_approve: yes, ...(note && { p_note: note }) })
const answers = (who, id, yes) => doAs(who, 'respond_swap', { p_id: id, p_accept: yes })
const seenAll = async (who) => doAs(who, 'mark_entries_seen', { p_ids: (await doAs(who, 'my_entries')).map((e) => e.id) })
const settle = async (who) => doAs(who, 'acknowledge_entries', { p_ids: (await doAs(who, 'my_entries')).map((e) => e.id) })
// Without when it happened: the checks' clock doesn't reach the database's.
const timeless = (list) => list.map((t) => t.replace(/,? \w{3} \w{3} \d+(?:, \d{4})?, \d+:\d\d [AP]M/g, ''))
const WEEKEND_19 = 'Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29'
// PC denies SC's weekend of Fri Apr 23, then SC's no call on Tue Mar 9.
async function twoDenials() {
  const call = await asks('SC', 'call', '2027-04-23'), noCall = await asks('SC', 'no_call', '2027-03-09')
  await decides('PC', call, false, 'JG asked first'); await decides('PC', noCall, false)
}

// The page in the plan's sketches, with JG's requests: something of every kind, open and settled.
async function sketched() {
  await confirmDays({ '2027-02-17': 'TC', '2027-03-24': 'TC', '2027-03-28': 'JG', '2027-04-24': 'JG', '2027-05-15': 'SC' })
  await itIs('2027-01-10'); await decides('PC', await asks('JG', 'no_call', '2027-02-09'), true); await doAs('JG', 'withdraw_request', { p_id: await asks('JG', 'vacation', '2027-02-19', '2027-02-19') })
  await offerAs('TC', 'JG', ['2027-02-17']); await settle('JG')
  await db.query("insert into assignments (day, person_id, source) select '2027-02-23', id, 'committed' from people where initials = 'JG'"); await itIs('2027-01-27')
  await doAs('PC', 'save_month', { p_month: '2027-02-01', p_days: await fillMonth(db, '2027-02-01', { '2027-02-23': await personOf('TC') }) }); await itIs('2027-03-01')
  await decides('PC', await asks('JG', 'call', '2027-06-04'), false, 'TC asked first'); await seenAll('JG')
  await offerAs('TC', 'JG', ['2027-03-24']); await offerAs('JG', 'PD', ['2027-03-28']); await answers('SC', await offerAs('JG', 'SC', ['2027-04-24'], ['2027-05-15']), false)
  await decides('PC', await asks('JG', 'call', '2027-05-11'), true); await asks('JG', 'vacation', '2027-07-12', '2027-07-16')
}

test('My requests as in the plan: every line starts with its days and says who it waits for, soonest first, and History opens and closes under it (#84) (phone)', async () => {
  await sketched()
  for (const width of BROWSER === 'iphone' ? [PHONE, SMALL] : [1360, PHONE, SMALL]) {
    const jg = await signIn('JG', width); await jg.evaluate(() => document.fonts.ready)
    if (width === 1360) { await mineIs(jg, '1 swap waiting for your answer, 2 new changes'); await tour(jg, 'my requests 1 calendar') }
    else { await menuSays(jg, width === PHONE && BROWSER === 'iphone' ? 3 : 1); await openMenu(jg); await tour(jg, `my requests ${width} menu`); assert.equal(await sideways(jg), 0) }
    await tab(jg, 'My requests'); await isOpen(jg)
    assert.deepEqual(timeless(await said(inCurrent(jg))).map((t) => t.replace(/New /, '')), [
      'Wed Mar 24 TC asks you to take it TC asked Waiting for you to answer Show on calendar',
      'Sun Mar 28 You asked PD to take it You asked Waiting for PD to answer Show on calendar Cancel',
      'Sat Apr 24, Sat May 15 Your trade with SC Declined You offered it SC declined it SC would have taken Sat Apr 24, and you Sat May 15. Waiting for you to acknowledge it Acknowledge Show on calendar',
      'Tue May 11 Call request Approved by PC You asked PC approved it Waiting for you to acknowledge it Acknowledge Ask to withdraw',
      'Fri Jun 4 – Sun Jun 6, Thu Jun 10 Call request Denied by PC You asked PC denied it “TC asked first” Waiting for you to acknowledge it Acknowledge',
      'Mon Jul 12 – Fri Jul 16 Vacation request You asked Waiting for a scheduler to decide Delete request'])
    await tour(jg, `my requests ${width} current`)
    for (const [text, color] of [['Waiting for you to answer', 'rgb(122, 62, 0)'], ['Waiting for PD to answer', 'rgb(138, 28, 18)']]) assert.equal(await jg.getByText(text).evaluate((e) => getComputedStyle(e).color), color)
    const [days, words] = await line(jg, 'Your trade with SC').evaluate((l) => ['.line-days', '.line-body'].map((c) => l.querySelector(c).getBoundingClientRect()).map(({ left, top, right, bottom }) => ({ left, top, right, bottom })))
    if (width === 1360) assert.ok(days.right <= words.left && days.top <= words.top + 1, 'days on the left'); else assert.ok(days.bottom <= words.top && days.left === words.left, 'days above the rest')
    // History starts closed, and a click, a tap or the keyboard opens and closes it.
    assert.equal(await fold(jg).getAttribute('aria-expanded'), 'false'); assert.equal(await inHistory(jg).locator('.mine-line').count(), 0); await openSettled(jg)
    assert.deepEqual(timeless(await said(inHistory(jg))), ['Tue Feb 23 PC gave your day to TC when saving February', 'Fri Feb 19 Vacation request Withdrawn You asked You took the request back', 'Wed Feb 17 TC asked you to take it Never answered TC asked', 'Tue Feb 9 No-call request Approved by PC You asked PC approved it You acknowledged it'], 'latest first, each thing once, with every step')
    assert.equal(await sideways(jg), 0); if (width <= PHONE) assert.deepEqual(await short(jg, '.main'), []); await jg.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await tour(jg, `my requests ${width} history`)
    await tap(fold(jg)); await inHistory(jg).locator('.mine-line').first().waitFor({ state: 'detached' })
    await fold(jg).focus(); await jg.keyboard.press('Enter'); await openSettled(jg); await jg.keyboard.press('Space'); await inHistory(jg).locator('.mine-line').first().waitFor({ state: 'detached' })
  }
  const jg = pages.JG; await openSettled(jg); await tap(button(jg, 'See every step on the History page')); await jg.locator('.story').first().waitFor(); assert.equal(await jg.innerText('h1'), 'History')
  const pd = await signIn('PD', PHONE); await tab(pd, 'My requests'); await line(pd, 'JG asks you to take it').waitFor(); await openSettled(pd); await see(pd, 'Nothing is settled yet.'); assert.equal(await pd.locator('.mine-line').count(), 1, 'only your own')
})

test('the whole trail on each line, with when each step happened: in Current, then in History, and both people of a swap see who acknowledged it (#84) (phone)', async () => {
  await confirmDays({ '2027-04-23': 'SC' }); const swap = await offerAs('JG', 'SC', [], ['2027-04-23']); await answers('SC', swap, true)
  const { created_at: asked, responded_at: answered } = (await db.query('select created_at, responded_at from swaps')).rows[0]
  for (const width of BROWSER === 'iphone' ? [PHONE] : [1360, SMALL]) {
    await db.query('delete from entries_seen'); const jg = await signIn('JG', width); await tab(jg, 'My requests'); await isOpen(jg)
    const steps = (page) => line(page, 'Fri Apr 23').locator('.line-steps > li').evaluateAll((l) => l.map((x) => [x.textContent.split(', ')[0], x.querySelector('time').dateTime, x.querySelector('time').getBoundingClientRect().width > 0]))
    const at = (t) => new Date(t).getTime(), got = await steps(jg); assert.deepEqual(got.map((s) => [s[0], at(s[1]), s[2]]), [['You asked', at(asked), true], ['SC confirmed it', at(answered), true]])
    await button(line(jg, 'Fri Apr 23'), 'Acknowledge').click(); await see(jg, 'Nothing is open right now.'); await openSettled(jg); const { rows: [seen] } = await db.query('select acknowledged_at from entries_seen')
    const sc = await signIn('SC', width); await mineIs(sc, /^My requests$/); await tab(sc, 'My requests'); await openSettled(sc)
    for (const [page, words] of [[jg, ['You asked', 'SC confirmed it', 'You acknowledged it']], [sc, ['JG asked', 'You confirmed it', 'JG acknowledged it']]]) {
      const now = await steps(page); assert.deepEqual(now.map((s) => s[0]), words); assert.deepEqual(now.map((s) => at(s[1])), [asked, answered, seen.acknowledged_at].map(at)); assert.ok(now.every((s) => s[2]))
      for (const t of await line(page, 'Fri Apr 23').locator('time').allInnerTexts()) assert.match(plain(t), /^\w{3} \w{3} \d+(, \d{4})?, \d+:\d\d [AP]M$/, 'a date and a time')
      assert.equal(await sideways(page), 0)
    }
    if (width === 1360) for (const x of await line(sc, 'Fri Apr 23').locator('.line-steps > li').all()) assert.ok((await x.boundingBox()).height < 26, 'each step fits on one row')
    await tour(sc, `my requests ${width} both people`)
  }
})

test('the number on My requests: up when someone does something, New until you leave the page, and Acknowledge moves the line to History (#84) (phone)', async () => {
  await confirmDays({ '2027-03-06': 'JG' }); await twoDenials(); await offerAs('JG', 'SC', ['2027-03-06'])
  for (const width of [PHONE, SMALL]) {
    if (width === SMALL) await db.query('delete from entries_seen')
    const sc = await signIn('SC', width); await menuSays(sc, 3); assert.equal(await sideways(sc), 0); assert.deepEqual(await short(sc, '.topbar'), [])
    await mineIs(sc, '1 swap waiting for your answer, 2 new changes'); assert.equal(await myRequestsTab(sc).locator('.badge').getAttribute('title'), '1 swap waiting for your answer, 2 new changes')
    await tab(sc, 'My requests'); await isOpen(sc); assert.equal(await sc.locator('.status.new').count(), 2); assert.equal(await line(sc, 'JG asks you to take it').locator('.status.new').count(), 0, "an offer isn't news: it waits for an answer")
    await menuSays(sc, 1); assert.match(await mineSays(sc), /^My requests ?1 ?1 swap waiting for your answer$/, 'seen or not, it counts until you answer'); await sc.keyboard.press('Escape'); assert.equal(await sc.locator('.status.new').count(), 2, 'New stays for the visit')
    await tab(sc, 'Calendar'); await tab(sc, 'My requests'); await isOpen(sc); assert.equal(await sc.locator('.status.new').count(), 0, 'not new the second time'); assert.equal(await inCurrent(sc).locator('.mine-line').count(), 3, "but seeing it isn't enough to settle it")
  }
  const sc = pages.SC; await openSettled(sc); await see(sc, 'Nothing is settled yet.')
  await tap(button(line(sc, 'Tue Mar 9'), 'Acknowledge')); await inHistory(sc).locator('.mine-line', { hasText: 'Tue Mar 9' }).waitFor(); await inCurrent(sc).locator('.mine-line', { hasText: 'Tue Mar 9' }).waitFor({ state: 'detached' })
  assert.equal(await sc.evaluate(() => document.activeElement.innerText), 'Current', 'the keyboard goes on from the top of the list')
  await refresh(sc); await tab(sc, 'My requests'); await isOpen(sc); assert.deepEqual(timeless(await said(inCurrent(sc))).map((t) => t.slice(0, 10)), ['Sat Mar 6 ', 'Mon Apr 19'])
  // PD overrules the one that was acknowledged: it comes back, and it's news again.
  await doAs('PD', 'overrule_request', { p_id: (await db.query("select id from requests where type = 'no_call'")).rows[0].id, p_approve: true }); await aMinuteLater(sc); await menuSays(sc, 2)
  await inCurrent(sc).locator('.mine-line', { hasText: 'PD overruled PC and approved it' }).waitFor(); assert.match(timeless(await said(inCurrent(sc)))[1], /^Tue Mar 9 New No-call request Approved by PD You asked PC denied it You acknowledged it PD overruled PC and approved it/)
  await itIs('2027-04-29'); const last = await signIn('SC', PHONE); await tab(last, 'My requests'); await isOpen(last); assert.equal(await inCurrent(last).locator('.mine-line').count(), 1)
  await itIs('2027-04-30'); const after = await signIn('SC', PHONE); assert.equal(await after.locator('.menu-btn').innerText(), 'Menu'); await tab(after, 'My requests'); await see(after, 'Nothing is open right now.'); await openSettled(after); assert.equal(await inHistory(after).locator('.mine-line').count(), 3)
})

test("while the page is open, a decision shows on the line that's there, a new line goes in at its date, and it counts until you click My requests again or leave (#84)", async () => {
  const first = await asks('SC', 'no_call', '2027-03-09'); await asks('SC', 'call', '2027-04-23'); const sc = await signIn('SC'); await tab(sc, 'My requests'); await isOpen(sc); await mineIs(sc, /^My requests$/)
  await line(sc, 'Tue Mar 9').evaluate((l) => { l.dataset.same = 'yes' })
  await decides('PC', first, false); await aMinuteLater(sc); await line(sc, 'PC denied it').waitFor(); assert.equal(await line(sc, 'PC denied it').getAttribute('data-same'), 'yes', 'the same line'); await mineIs(sc, '1 new change')
  await confirmDays({ '2027-03-16': 'JG' }); await db.query("update entries_start set after_id = 0"); await db.query('delete from entries_seen')
  await doAs('JG', 'propose_swap', { p_to: await personOf('SC'), p_give: ['2027-03-16'] }); await aMinuteLater(sc); await line(sc, 'JG asks you').waitFor()
  const order = (await said(inCurrent(sc))).map((t) => t.match(/^\w{3} \w{3} \d+/)[0]); assert.ok(order.indexOf('Tue Mar 9') < order.indexOf('Tue Mar 16') && order.indexOf('Tue Mar 16') < order.indexOf('Mon Apr 19'), order.join())
  await aMinuteLater(sc); await mineIs(sc, 'new change') // still there a minute later: nobody clicked
  await tab(sc, 'My requests'); await mineIs(sc, /^My requests\s*1/); await mineIs(sc, /[^,] waiting for your answer$/)
  await isOpen(sc); assert.equal(await sc.locator('.status.new').count(), 1, 'the one the number was for'); await tab(sc, 'My requests'); await isOpen(sc); assert.equal(await sc.locator('.status.new').count(), 0, 'and only for that visit')
  await decides('PC', await asks('SC', 'no_call', '2027-03-10'), true); await aMinuteLater(sc); await mineIs(sc, '1 new change'); await tab(sc, 'Calendar'); await mineIs(sc, /[^,] waiting for your answer$/)
  await refresh(sc); await see(sc, 'December 2026'); assert.match(await mineSays(sc), /^My requests ?1 ?1 swap waiting for your answer$/, 'the database knows')
})

test("two devices: seen or acknowledged on one is the same on the other, whose New stays until you leave it (#84)", async () => {
  await twoDenials(); const work = await signIn('SC'); await mineIs(work, '2 new changes'); const phone = await signIn('SC', PHONE)
  const home = await signIn('SC'); await tab(home, 'My requests'); await isOpen(home); await tab(phone, 'My requests'); await isOpen(phone); await phone.locator('.menu-btn .badge').waitFor({ state: 'detached' })
  await aMinuteLater(work); await mineIs(work, /^My requests$/)
  await tap(button(line(phone, 'Tue Mar 9'), 'Acknowledge')); await inCurrent(phone).locator('.mine-line', { hasText: 'Tue Mar 9' }).waitFor({ state: 'detached' })
  assert.equal(await home.locator('.status.new').count(), 2); await aMinuteLater(home); await inCurrent(home).locator('.mine-line', { hasText: 'Tue Mar 9' }).waitFor({ state: 'detached' }); assert.equal(await home.locator('.status.new').count(), 1, 'the one still there stays New until you leave')
  await aMinuteLater(work); await tab(work, 'My requests'); await line(work, 'Mon Apr 19').waitFor(); assert.equal(await work.locator('.mine-line').count(), 1); assert.equal(await work.locator('.status.new').count(), 0)
  // Acknowledged on both at once: the second click finds nothing left to do, and that isn't an error.
  await button(work, 'Acknowledge').click(); await see(work, 'Nothing is open right now.'); await button(home, 'Acknowledge').click(); await see(home, 'Nothing is open right now.'); assert.equal(await home.locator('.error').count(), 0)
})

test("one Acknowledge covers the news on the line, and not a decision the page didn't have yet (#84)", async () => {
  const id = await asks('SC', 'no_call', '2027-03-09'); await decides('PC', id, true); await doAs('PD', 'overrule_request', { p_id: id, p_approve: false })
  const sc = await signIn('SC'); await mineIs(sc, '2 new changes'); await tab(sc, 'My requests'); await isOpen(sc)
  assert.deepEqual(timeless(await said(inCurrent(sc))), ['Tue Mar 9 New No-call request Denied by PD You asked PC approved it PD overruled PC and denied it Waiting for you to acknowledge it Acknowledge'], 'every step, oldest first')
  await doAs('PD', 'overrule_request', { p_id: id, p_approve: true }); await button(sc, 'Acknowledge').click() // the page is a minute old
  await line(sc, 'PD changed the decision and approved it').waitFor(); assert.match(timeless(await said(inCurrent(sc)))[0], /PD overruled PC and denied it PD changed the decision and approved it You acknowledged it Waiting/); await mineIs(sc, '1 new change')
  await button(sc, 'Acknowledge').click(); await see(sc, 'Nothing is open right now.'); await openSettled(sc); const before = 'You asked PC approved it PD overruled PC and denied it PD changed the decision and approved it You acknowledged it You acknowledged it'; assert.deepEqual(timeless(await said(inHistory(sc))), [`Tue Mar 9 No-call request Approved by PD ${before} Ask to withdraw`])
  // Asking to withdraw opens it again, from History.
  await button(sc, 'Ask to withdraw').click(); await line(sc, 'Waiting for a scheduler to decide').waitFor(); assert.deepEqual(timeless(await said(inCurrent(sc))), [`Tue Mar 9 No-call request ${before} You asked to withdraw it Waiting for a scheduler to decide`]); await see(sc, 'Nothing is settled yet.')
})

test("if marking as seen fails the number stays, and a load that began before the page was opened can't bring it back (#84)", async () => {
  await twoDenials(); const sc = await signIn('SC'); await mineIs(sc, '2 new changes'); let tries = 0
  const broken = (r) => { tries++; return r.fulfill({ status: 400, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"message":"no connection"}' }) }
  await sc.route(/rpc\/mark_entries_seen/, broken); const answered = sc.waitForResponse(/rpc\/mark_entries_seen/); await tab(sc, 'My requests'); await isOpen(sc); await answered
  await aMinuteLater(sc); await mineIs(sc, '2 new changes'); assert.equal(await sc.locator('.error').count(), 0, 'nothing else is wrong'); assert.ok(await button(line(sc, 'Tue Mar 9'), 'Acknowledge').isEnabled()); assert.ok(tries > 0)
  await sc.unroute(/rpc\/mark_entries_seen/, broken); await tab(sc, 'Calendar'); await mineIs(sc, /^My requests$/) // leaving tries again
  // A load begins, and answers only after My requests was opened.
  await decides('PC', await asks('SC', 'no_call', '2027-03-10'), true); await aMinuteLater(sc); await mineIs(sc, '1 new change')
  let letGo; const held = new Promise((r) => { letGo = r }); let asked; const began = new Promise((r) => { asked = r })
  await sc.route(/rpc\/my_page/, async (r) => { const old = await r.fetch(); assert.match(await old.text(), /"seen":\s*false/); asked(); await held; await r.fulfill({ response: old }) }, { times: 1 })
  await aMinuteLater(sc, () => began); await tab(sc, 'My requests'); await mineIs(sc, /^My requests$/)
  const late = sc.waitForResponse(/rpc\/my_page/); letGo(); await late; await sc.waitForTimeout(300); assert.equal(await mineSays(sc), 'My requests')
})

test('an offer nobody answered and a request nobody decided move to History the day after their last day, and both Histories say so (#84)', async () => {
  await itIs('2026-12-24'); await confirmDays({ '2026-12-28': 'JG', '2026-12-30': 'SC' }); const id = await offerAs('JG', 'SC', ['2026-12-28'], ['2026-12-30'])
  await db.query("insert into requests (person_id, type, days, approver_role) select id, 'no_call', '{2026-12-30}', 'call_scheduler' from people where initials = 'JG'")
  for (const [today, there] of [['2026-12-30', true], ['2026-12-31', false]]) {
    await itIs(today); const [sc, jg] = [await signIn('SC'), await signIn('JG')]
    if (there) await mineIs(sc, '1 swap waiting for your answer'); else assert.equal(await mineSays(sc), 'My requests')
    for (const [page, n] of [[sc, 1], [jg, 2]]) {
      await tab(page, 'My requests'); await isOpen(page); assert.equal(await inCurrent(page).locator('.mine-line').count(), there ? n : 0, today); await openSettled(page); assert.equal(await inHistory(page).locator('.mine-line').count(), there ? 0 : n, today)
    }
    if (!there) assert.deepEqual(timeless(await said(inHistory(jg))), ['Wed Dec 30 No-call request Never decided A fix in the database added it Delete request', 'Mon Dec 28, Wed Dec 30 Your trade with SC Never answered You offered it SC would have taken Mon Dec 28, and you Wed Dec 30.'])
    await tab(jg, 'History'); for (const [title, ran] of [['JG offered SC a trade', 'Never answered'], ['JG asked for no call', 'Never decided']]) { await story(jg, title).waitFor(); assert.match(await story(jg, title).innerText(), there ? /Waiting|Pending/ : new RegExp(ran), `${title} on ${today}`) }
    await tour(jg, `history ${there ? 'last day' : 'the day after'}`)
  }
  const jg = await openApp('JG', 1360, `/#swap=${id}`); await enterPassword(jg, 'JG'); await see(jg, 'Waiting for SC to confirm or decline.'); assert.equal(await jg.getByText('cancel it on My requests').count(), 0, "it can't be cancelled there any more")
  const sc = await openApp('SC', 1360, `/#swap=${id}`); await enterPassword(sc, 'SC'); await button(deciding(sc), 'Decline').click(); await see(sc, 'Declined. Nothing changed on the schedule.'); assert.equal(await statusOf(id), 'declined')
})

test('every kind of news is on the line it is about, in the words History uses, for the right people (#84)', async () => {
  await confirmDays({ '2027-03-06': 'JG', '2027-03-16': 'JG' }); const TC = await personOf('TC')
  const yes = await asks('JG', 'call', '2027-04-23'); await decides('PC', yes, true); await doAs('PD', 'overrule_request', { p_id: yes, p_approve: false })
  const vac = await asks('TC', 'vacation', '2027-04-12', '2027-04-16'); await decides('PC', vac, true); await doAs('PD', 'take_back_vacation', { p_person: TC, p_days: ['2027-04-16'] })
  await answers('SC', await offerAs('JG', 'SC', ['2027-03-06']), true); await doAs('JG', 'cancel_swap', { p_id: await offerAs('JG', 'SC', ['2027-03-16']) })
  await itIs('2027-01-15'); await doAs('PC', 'save_month', { p_month: '2027-02-01', p_days: await fillMonth(db, '2027-02-01', { '2027-02-13': TC }) }) // SC's, from the holiday sign-up
  await db.query("update assignments set person_id = (select id from people where initials = 'SC') where day = '2027-03-16'")
  const ACK = 'Waiting for you to acknowledge it Acknowledge'
  const wants = {
    JG: [4, `Sat Mar 6 New You asked SC to take it Confirmed You asked SC confirmed it ${ACK} Show on calendar`, `Tue Mar 16 New A fix in the database moved Tue Mar 16 from you to SC ${ACK}`, `${WEEKEND_19} New Call request Denied by PD You asked PC approved it PD overruled PC and denied it ${ACK}`],
    SC: [3, `Sat Feb 13 New PC gave your day to TC when saving February ${ACK}`, `Tue Mar 16 New JG asked you to take it Cancelled JG asked JG cancelled it ${ACK} Show on calendar`, `Tue Mar 16 New A fix in the database moved Tue Mar 16 from JG to you ${ACK}`],
    TC: [3, `Sat Feb 13 New PC gave you SC's day when saving February ${ACK}`, `Mon Apr 12 – Thu Apr 15 New Vacation request Approved by PC You asked PC approved it ${ACK} Give back all 4 days`, `Fri Apr 16 New Vacation request Taken back by PD You asked PC approved it PD took back Fri Apr 16 ${ACK}`],
    PC: [2, `Fri Apr 16 New PD took back Fri Apr 16 from TC's vacation ${ACK}`, `${WEEKEND_19} New PD overruled you and denied JG's call request ${ACK}`],
    PD: [0], MW: [0],
  }
  for (const [who, [n, ...want]] of Object.entries(wants)) {
    const page = await signIn(who); if (n) await mineIs(page, `${n} new changes`); await tab(page, 'My requests'); await isOpen(page)
    assert.deepEqual(timeless(await said(inCurrent(page))), want, who); if (n) await tour(page, `my requests news for ${who}`)
  }
  const mw = pages.MW; await tab(mw, 'History'); await button(mw, 'Show all months').click(); await story(mw, 'JG asked for call').waitFor(); const history = plain(await mw.innerText('.history'))
  for (const words of ['PC approved it', 'PD overruled PC and denied it', "SC confirmed JG's swap. Now SC has Sat Mar 6", 'JG cancelled the offer to SC', 'PD took back Fri Apr 16', 'Sat Feb 13 went from SC to TC', 'A fix in the database moved Tue Mar 16 from JG to SC']) assert.ok(history.includes(words), words)
  await tap(button(pages.JG, 'Show swap with SC Sat Mar 6 on the calendar')); await see(pages.JG, 'SC confirmed this swap'); assert.equal(await pages.JG.innerText('h1'), 'March 2027')
})

// ---------- The How to page (#88) ----------
// Every task on the page is followed here step by step, on a computer and again on a phone. The names to click come from
// src/howTo.js, so a button that's renamed or taken out makes that task's check fail until its steps say so too.
// `names` is every name in the task, in the order it's written. `click` and `see` find one on the screen, by the words people
// can see there. What goes in its {curly brackets} here is `parts`, or what the page itself uses as the example (BB is SC).
// The menu doesn't count: the steps call its pages by name, without stars, and there's a History on My requests too.
// `done` fails if the check never came across one of the names, so none can be left out.
const EXAMPLE = { BB: 'SC' }
async function onTheScreen(page, name, parts, within) {
  const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const says = name.split(/\{([^}]*)\}/).map((t, i) => { const p = i % 2 ? parts[(i - 1) / 2] ?? EXAMPLE[t] ?? t : t; return i % 2 && !p ? '.*' : escape(p) }).join('')
  const found = await page.waitForFunction(([like, where]) => {
    const text = (el, skip) => { const copy = el.cloneNode(true); for (const x of copy.querySelectorAll(skip)) x.remove(); return copy.textContent.replace(/\s+/g, ' ').trim() }
    const all = [...document.querySelectorAll(where.split(',').flatMap((w) => ['button', 'summary', 'label', 'a', 'h2', 'h3'].map((t) => `${w} ${t}`)).join())]
    return all.find((el) => el.getClientRects().length && !el.closest('nav') && ['.sr', '.sr, [aria-hidden]'].some((skip) => new RegExp(`^${like}$`).test(text(el, skip))))
  }, [says, within]).catch(() => { throw new Error(`The steps say "${name}", but there's no "${says}" on the screen.`) })
  return found.asElement()
}
function howTo(page, id, phone) {
  const t = TASKS.find((x) => x.id === id)
  const said = [...t.steps.flatMap(saidIn), ...(t.tips ?? []).filter((x) => phone || !x.startsWith('On a phone')), t.example ?? '', ...(t.more ?? []).map((m) => m.text)]
  const names = [...new Set(said.flatMap(namesIn))]
  const left = new Set(names)
  const find = async (name, parts, within = 'body') => { assert.ok(names.includes(name), `the steps of "${t.title}" don't have "${name}"`); const el = await onTheScreen(page, name, parts, within); left.delete(name); return el }
  return {
    names,
    see: (name, ...parts) => find(name, parts),
    click: async (name, ...parts) => { const el = await find(name, parts); await (touch.has(page) ? el.tap() : el.click()) },
    skip: (name) => left.delete(name),
    done: () => assert.deepEqual([...left], [], `names in the steps of "${t.title}" that this check never looked for`),
  }
}
// `follow` gets the names, already on a page as wide as the screen it's for. `open(who)` signs someone in there.
const checkTask = (id, follow) => {
  const { n, title } = TASKS.find((t) => t.id === id)
  for (const phone of [false, true]) test(`How to ${n}, ${title}: its steps work word for word, on a ${phone ? 'phone' : 'computer'} (#88)${phone ? ' (phone)' : ''}`, () => follow({ phone, width: phone ? PHONE : undefined, steps: (page) => howTo(page, id, phone) }))
}
const clickDay = async (page, iso) => { await month(page, monthOf(iso)); await tap(cell(page, iso).locator('.dn')); await page.locator('.day-popup').waitFor() }
const closeDay = async (page) => { await tap(button(page, 'Close')); await page.locator('.day-popup').waitFor({ state: 'detached' }) }
const choose = (page, label) => tap(page.locator('.day-popup .radios label', { hasText: label })) // which days of a package
const MAY_WEEKEND = ['2027-05-10', '2027-05-14', '2027-05-15', '2027-05-16', '2027-05-20'] // the weekend in the page's examples
const theirs = (who, days) => Object.fromEntries(days.map((d) => [d, who]))
const holds = async (iso) => (await db.query('select p.initials from assignments a join people p on p.id = a.person_id where a.day = $1', [iso])).rows[0]?.initials

checkTask('sign-in', async ({ width, steps }) => {
  const page = await openApp('NN', width); const how = steps(page); const [start, create, confirm, forgot, demo] = how.names
  await how.click(start)
  await page.getByLabel('Your name').fill('New Person'); await page.getByLabel('Initials you go by').fill('NN'); await page.getByLabel('Email for messages').fill('nn@test'); await page.getByLabel('Password').fill('12345678')
  await how.click(create); await see(page, 'Look for an email from Anesthesia Schedule (check spam too)')
  await page.goto(`${address}/?token_hash=from-the-email&type=email`); await how.click(confirm) // the link in the email
  await enterPassword(page, 'NN'); await see(page, 'waiting for a scheduler to approve it') // the real link signs them in by itself
  const { rows: [asked] } = await db.query("select id from account_requests where status = 'pending'")
  await doAs('PC', 'decide_account', { p_id: asked.id, p_approve: true, p_initials: 'NN' })
  await aMinuteLater(page, () => page.waitForSelector('.topbar')); assert.match(await page.innerText('body'), /Call Schedule/, 'the schedule opened by itself')
  await openMenu(page); await tap(button(page, 'Sign out')); await how.see(demo); await how.click(forgot); await see(page, 'Reset your password') // the demo has checks of its own, at the end
  how.done()
})

checkTask('call', async ({ width, steps }) => {
  const jg = await signIn('JG', width); const how = steps(jg); const [back, on, call, noCall] = how.names
  await tab(jg, 'Calendar'); for (const m of ['January', 'February', 'March', 'April', 'May', 'June']) { await how.click(on); await jg.locator('h1', { hasText: `${m} 2027` }).waitFor() }
  await how.click(back); await jg.locator('h1', { hasText: 'May 2027' }).waitFor()
  await tap(cell(jg, '2027-05-14').locator('.dn'))
  await see(jg, 'A call request here covers Mon May 10, Fri May 14 – Sun May 16, Thu May 20.'); await see(jg, 'A no-call request covers Fri May 14 – Sun May 16.'); await see(jg, 'close Thursday, Apr 15.')
  await jg.getByLabel('Note (optional)').fill('family visiting'); await how.see(noCall); await how.click(call); await see(jg, 'Call request sent'); await tap(button(jg, 'Done'))
  await tap(cell(jg, '2027-05-26').locator('.dn')); await how.click(noCall); await see(jg, 'No-call request sent'); await tap(button(jg, 'Done'))
  const denied = await asks('JG', 'call', '2027-05-05'); await refresh(jg); await month(jg, 'May 2027')
  for (const d of ['2027-05-14', '2027-05-26', '2027-05-05']) await cell(jg, d).locator('.chip.pending').waitFor() // red
  for (const r of (await db.query("select id from requests where status = 'pending'")).rows) await decides('PC', r.id, r.id !== denied)
  await refresh(jg); await month(jg, 'May 2027'); await cell(jg, '2027-05-14').locator('.chip.approved.call').waitFor(); await cell(jg, '2027-05-26').locator('.chip.approved.no_call').waitFor() // green, purple
  assert.equal(await cell(jg, '2027-05-05').locator('.chip').count(), 0, 'a denied one leaves the calendar'); assert.equal(await holds('2027-05-14'), 'JG')
  how.done()
})

checkTask('vacation', async ({ width, steps }) => {
  const jg = await signIn('JG', width); const how = steps(jg); const [ask, sendAny, send, add] = how.names
  await clickDay(jg, '2027-06-07'); await how.click(ask); await vacCard(jg).waitFor(); assert.deepEqual(await marked(jg, 'pick'), ['2027-06-07'], 'that day is now picked')
  for (const d of ['08', '09', '10', '11', '14', '14']) await tap(cell(jg, `2027-06-${d}`).locator('.dn')) // the 14th again, to take it out
  await how.see(sendAny); assert.match(await vacCard(jg).innerText(), /Mon Jun 7 – Fri Jun 11[\s\S]*Sat Jun 12/)
  await how.click(send, '5 days'); await see(jg, 'Vacation request sent for'); await tap(button(jg, 'Done')); await cell(jg, '2027-06-09').locator('.chip.pending').waitFor()
  await tap(cell(jg, '2027-06-09').locator('.dn')); await how.click(add); await vacCard(jg).waitFor(); await tap(button(jg, 'Cancel'))
  await decides('PC', (await db.query('select id from requests')).rows[0].id, true); await refresh(jg); await month(jg, 'June 2027'); await cell(jg, '2027-06-09').locator('.chip.approved.vacation').waitFor() // blue
  how.done()
})

checkTask('change', async ({ width, steps }) => {
  await asks('JG', 'no_call', '2027-05-04'); await decides('PC', await asks('JG', 'call', '2027-05-26'), true); await decides('PC', await asks('JG', 'vacation', '2027-06-07', '2027-06-11'), true)
  const jg = await signIn('JG', width); const how = steps(jg); const [del, withdraw, giveOne, giveAll, keep, giveThem] = how.names
  await tab(jg, 'My requests'); await line(jg, 'Tue May 4').waitFor(); await how.click(del); await line(jg, 'Tue May 4').waitFor({ state: 'detached' })
  await clickDay(jg, '2027-05-26'); await how.click(withdraw); await see(jg, 'Asked to withdraw. The scheduler has to release the days.'); await tap(button(jg, 'Done'))
  await clickDay(jg, '2027-06-11'); await how.click(giveOne, 'Fri Jun 11'); await see(jg, 'Give back Fri Jun 11?'); await how.click(keep)
  await how.click(giveAll, '5'); await see(jg, 'Give back Mon Jun 7 – Fri Jun 11?'); await how.click(giveThem, '5 days'); await see(jg, 'You stay off until a scheduler releases the days.')
  assert.deepEqual((await db.query('select type, status from requests order by type')).rows.map((r) => `${r.type} ${r.status}`).sort(), ['call withdrawal_pending', 'no_call withdrawn', 'vacation withdrawal_pending'])
  how.done()
})

checkTask('give', async ({ width, steps }) => {
  await confirmDays({ ...theirs('JG', MAY_WEEKEND), '2027-06-02': 'SC' })
  const jg = await signIn('JG', width); const how = steps(jg); const [heading, giveAway, trade, ask, offer, cancel] = how.names
  await clickDay(jg, '2027-05-15'); await how.see(heading); await jg.selectOption('.swap-box select', { label: 'SC' })
  await choose(jg, /^ ?All my days/); await how.see(giveAway, 'them'); await how.see(ask, 'SC', 'them'); await choose(jg, /^ ?Just /)
  await how.click(giveAway, 'it'); await how.click(ask, 'SC', 'it'); await see(jg, 'Asked SC to take Sat May 15.'); assert.equal(await holds('2027-05-15'), 'JG', 'nothing changes yet'); await tap(button(jg, 'Done'))
  await tab(jg, 'My requests'); await line(jg, 'Sat May 15').waitFor(); await how.click(cancel); await line(jg, 'Sat May 15').waitFor({ state: 'detached' })
  await clickDay(jg, '2027-05-20'); await jg.selectOption('.swap-box select', { label: 'SC' }); await how.click(trade, 'SC'); await tap(tick(jg, 'Wed Jun 2')); await how.click(offer, 'SC'); await see(jg, 'Trade offered to SC.')
  const { rows: [{ id }] } = await db.query("select id from swaps where status not in ('cancelled')"); await answers('SC', id, true); assert.equal(await holds('2027-05-20'), 'SC'); assert.equal(await holds('2027-06-02'), 'JG')
  how.done()
})

checkTask('get', async ({ width, steps }) => {
  await confirmDays({ ...theirs('SC', MAY_WEEKEND), '2027-06-02': 'JG' })
  const jg = await signIn('JG', width); const how = steps(jg); const [heading, justAsk, trade, ask, offer] = how.names
  await clickDay(jg, '2027-05-15'); await how.see(heading, 'SC'); await choose(jg, /^ ?All SC's days/); await how.see(justAsk, 'them'); await how.see(ask, 'SC', 'them'); await choose(jg, /^ ?Just Sat/)
  await how.click(justAsk, 'it'); await how.click(ask, 'SC', 'it'); await see(jg, 'Asked SC for Sat May 15.'); assert.equal(await holds('2027-05-15'), 'SC', 'nothing changes yet'); await tap(button(jg, 'Done'))
  await clickDay(jg, '2027-05-20'); await how.click(trade); await tap(tick(jg, 'Wed Jun 2')); await how.click(offer, 'SC'); await see(jg, 'Trade offered to SC.')
  how.done()
})

checkTask('answer', async ({ width, steps }) => {
  await decides('PC', await asks('JG', 'no_call', '2027-05-15'), true)
  await confirmDays({ '2027-05-15': 'SC', '2027-05-19': 'SC', '2027-05-26': 'SC', '2027-06-08': 'SC', '2027-06-02': 'JG' })
  await offerAs('SC', 'JG', ['2027-05-15']); await offerAs('SC', 'JG', ['2027-05-19']); await offerAs('SC', 'JG', ['2027-05-26'], ['2027-06-02']); await offerAs('SC', 'JG', ['2027-06-08'])
  const jg = await signIn('JG', width); const how = steps(jg); const [show, swap, trade, decline, giveUp] = how.names
  await mineIs(jg, '4'); await tab(jg, 'My requests') // the number next to it
  const next = async (days) => { await tab(jg, 'My requests'); await line(jg, days).getByText('Waiting for you').waitFor(); await how.click(show); await deciding(jg).waitFor(); assert.match(await deciding(jg).innerText(), new RegExp(days)) } // soonest first, so it's the top one
  const answered = async () => { await outcome(jg).locator('.ok').waitFor(); await tap(button(jg, 'Done')) }
  await next('Sat May 15'); await see(jg, "You're approved for no call Sat May 15"); await how.click(giveUp, 'Sat May 15'); await answered(); assert.equal(await holds('2027-05-15'), 'JG')
  await next('Wed May 19'); await how.click(swap); await answered(); assert.equal(await holds('2027-05-19'), 'JG')
  await next('Wed May 26'); await how.click(trade); await answered(); assert.equal(await holds('2027-05-26'), 'JG'); assert.equal(await holds('2027-06-02'), 'SC')
  await next('Tue Jun 8'); await how.click(decline); await answered(); assert.equal(await holds('2027-06-08'), 'SC')
  how.done()
})

checkTask('follow', async ({ width, steps }) => {
  const id = await asks('JG', 'call', '2027-05-26'); await decides('PC', id, false, 'TC asked first')
  const jg = await signIn('JG', width); const how = steps(jg); const [current, acknowledge, history, ofThisDay] = how.names
  await tab(jg, 'My requests'); await how.see(current); await isOpen(jg)
  const says = plain(await line(jg, 'Wed May 26').innerText()); assert.match(says, /You asked,? .*\d:\d\d [AP]M PC denied it,? .*\d:\d\d [AP]M .*Waiting for you to acknowledge it/)
  await how.click(acknowledge); await inCurrent(jg).getByText('Nothing is open right now.').waitFor(); await how.click(history); await inHistory(jg).locator('.mine-line', { hasText: 'Wed May 26' }).waitFor()
  await clickDay(jg, '2027-05-26'); await how.click(ofThisDay); await jg.locator('.day-popup .trail').getByText("PC denied JG's call request").waitFor(); await closeDay(jg)
  await tab(jg, 'History'); await story(jg, 'JG asked for call').waitFor()
  how.done()
})

checkTask('phone', async ({ width, steps }) => { // up to the calendar app's own screens, which aren't ours
  const jg = await signIn('JG', width); const how = steps(jg); const [heading, make, copy, ...apps] = how.names
  await jg.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.copied = t } } }))
  await tab(jg, 'Settings'); await how.see(heading); await how.click(make); await see(jg, 'Your link is ready.'); await how.click(copy); await see(jg, 'Copied.'); assert.equal(await jg.evaluate(() => window.copied), await linkIn(jg))
  assert.equal(apps.length, 3); for (const app of apps) await how.click(app)
  assert.equal(await linkCard(jg).locator('details[open] ol').count(), 3, 'the steps for each app are open')
  how.done()
})

checkTask('emails', async ({ width, steps }) => {
  const jg = await signIn('JG', width); const how = steps(jg); const [heading, replies] = how.names
  const saved = async () => { await see(jg, 'Saved.'); return (await db.query("select notify from people where initials = 'JG'")).rows[0].notify }
  await tab(jg, 'Settings'); await how.see(heading); await tap(jg.getByLabel("Swaps I'm part of")); assert.equal((await saved()).swaps, false)
  await how.see(replies); await tap(jg.getByLabel('Let people reply to my emails')); await see(jg, 'hitting Reply goes nowhere'); await jg.waitForTimeout(200); assert.equal((await saved()).replies, false)
  how.done()
})

checkTask('decide', async ({ width, steps }) => {
  await decides('PC', await asks('TC', 'no_call', '2027-06-02'), true); await decides('PC', await asks('SC', 'no_call', '2027-06-08'), true)
  for (const [who, d] of [['TC', '2027-06-02'], ['SC', '2027-06-08']]) await doAs(who, 'withdraw_request', { p_id: (await db.query("select id from requests where days = array[$1::date]", [d])).rows[0].id })
  await asks('SC', 'no_call', '2027-05-04'); await asks('JG', 'call', '2027-05-26'); await asks('MW', 'call', '2027-05-06')
  const mw = await signIn('MW', width); const how = steps(mw); const [show, approve, deny, next, done, release, keepIt, takeBack, afterAll] = how.names
  await tab(mw, 'Approvals'); assert.equal(await shows(mw).count(), 4, "MW's own isn't there: another scheduler decides it")
  await how.click(show); await deciding(mw).waitFor(); await see(mw, 'Fits the rules.'); await see(mw, "SC's 2027 counts"); await mw.getByLabel('Note to SC (optional)').fill('enjoy'); await how.click(approve); await see(mw, 'Approved. SC is off call Tue May 4.')
  await how.click(next); await see(mw, 'JG · call'); await how.click(deny); await see(mw, "Denied. JG's call request is off the calendar.")
  await how.click(next); await see(mw, 'TC · withdraw no call'); await how.click(release); await see(mw, 'Released.')
  await how.click(next); await see(mw, 'SC · withdraw no call'); await how.click(keepIt); await see(mw, 'Kept as is.'); await how.click(done)
  await clickDay(mw, '2027-05-26'); await how.click(afterAll); await see(mw, 'Puts JG on call Wed May 26.'); await how.click(approve); await see(mw, "Approved. JG's request was denied before."); assert.equal(await holds('2027-05-26'), 'JG')
  await how.click(takeBack); await see(mw, 'Opens up Wed May 26.'); await tap(mw.locator('.confirm .danger')); await see(mw, 'Approval taken back.'); assert.equal(await holds('2027-05-26'), undefined)
  how.done()
})

checkTask('build', async ({ phone, width, steps }) => {
  await asks('TC', 'call', '2027-02-09')
  const pc = await signIn('PC', width); const how = steps(pc); const [start, save, everyone, stop, again, undo, justSave, more] = how.names
  const stopBuilding = async () => { if (phone) await how.click(more); await how.click(stop); await pc.locator('.build-bar').waitFor({ state: 'detached' }) }
  await month(pc, 'February 2027'); await how.click(start, 'February'); await pc.locator('.build-bar').waitFor()
  if (phone) await tap(button(pc, 'Decide this request before you can save')); assert.ok(await saveButton(pc).isDisabled())
  await tap(shows(pc).first()); await tap(button(deciding(pc), 'Approve')); await see(pc, 'Approved. TC is on call Tue Feb 9.'); await tap(button(pc, 'Done'))
  const bar = pc.locator('.build-bar .progress'); const filled = (n) => bar.filter({ hasText: `${n} of 28` }).waitFor()
  await filled(7); await put(pc, '2027-02-26', 'TC'); await filled(12); await how.click(undo); await filled(7); await put(pc, '2027-02-26', 'TC', { just: true }); await filled(8)
  await tap(cell(pc, '2027-02-10').locator('.dn')); assert.ok(await pick(pc, 'TC').isDisabled()); await see(pc, "Can't: "); await closeDay(pc) // a grayed-out name says why
  await stopBuilding(); await how.click(again, 'February'); await filled(8); await stopBuilding() // the draft was kept
  await finishDraft('PC', '2027-02-01'); await refresh(pc); await month(pc, 'February 2027'); await how.click(again, 'February'); await filled(28)
  if (phone) { how.skip(save); await how.click(justSave) } else await how.click(save, 'February') // the tip says so: on a phone, Save is just Save
  await how.click(everyone); await see(pc, 'February 2027 is saved.')
  how.done()
})

checkTask('change-month', async ({ phone, width, steps }) => {
  await itIs('2027-01-20'); await doAs('PC', 'save_month', { p_month: '2027-02-01', p_days: await fillMonth(db, '2027-02-01') })
  const pc = await signIn('PC', width); const how = steps(pc); const [change, save, everyone, justSave] = how.names
  await month(pc, 'February 2027'); await how.click(change, 'February'); await pc.locator('.build-bar').waitFor()
  const had = await holds('2027-02-06'); await tap(cell(pc, '2027-02-06').locator('.dn')); await pc.locator('.day-popup .radios label').nth(1).waitFor(); await choose(pc, /^ ?Just /) // the whole package, or just that day
  const other = pc.locator('.day-popup .pick:enabled', { hasNot: pc.locator('b', { hasText: new RegExp(`^${had}$`) }) }).first(); const now = await other.locator('b').first().innerText(); await tap(other); await pc.locator('.day-popup').waitFor({ state: 'detached' })
  if (phone) { how.skip(save); await how.click(justSave) } else await how.click(save, 'February') // as the tip says
  await see(pc, `loses Sat Feb 6 to ${now}`); await how.click(everyone); await see(pc, `Emailed ${had}`); assert.equal(await holds('2027-02-06'), now)
  how.done()
})

checkTask('take-back', async ({ width, steps }) => {
  await onVacation('JG', ['2027-06-07', '2027-06-08', '2027-06-09', '2027-06-10', '2027-06-11'], 'MW')
  const pc = await signIn('PC', width); const how = steps(pc); const [open, take, putBack, putThem] = how.names
  await clickDay(pc, '2027-06-11'); await how.click(open); await see(pc, 'which the vacation blocks now'); await pc.getByLabel('Note to JG (optional)').fill('short that Friday')
  await how.click(take, ' Fri Jun 11'); await see(pc, "Took back Fri Jun 11 from JG's vacation."); await see(pc, 'Emailed JG')
  await tap(button(pc, 'Done')); await clickDay(pc, '2027-06-11'); await how.click(putBack); await see(pc, 'JG will be off Fri Jun 11 again'); await how.click(putThem, ' Fri Jun 11'); await see(pc, 'JG is off then again.')
  await doAs('PD', 'take_back_vacation', { p_person: await personOf('JG'), p_days: ['2027-06-10'] }); await refresh(pc); await clickDay(pc, '2027-06-10'); await see(pc, "The chair's decision is final, so only the chair can put it back.")
  how.done()
})

checkTask('account', async ({ width, steps }) => {
  for (const [who, name] of [['NN', 'New Person'], ['XX', 'Not Us']]) await db.query('insert into auth.users (email, raw_user_meta_data) values ($1, $2::jsonb)', [`${who.toLowerCase()}@test`, JSON.stringify({ initials: who, full_name: name })])
  const pc = await signIn('PC', width); const how = steps(pc); const [heading, approve, deny] = how.names
  await tab(pc, 'Approvals'); const first = /New account · (.+)/.exec(await (await how.see(heading)).innerText())[1]; const second = first === 'New Person' ? 'Not Us' : 'New Person'
  await see(pc, 'as a new call taker.'); await how.click(approve); await pc.getByText(first).waitFor({ state: 'detached' })
  await how.see(heading, ` · ${second}`); await how.click(deny); await pc.getByText(second).waitFor({ state: 'detached' }); await see(pc, 'Nothing is waiting for you.')
  assert.equal((await db.query("select count(*)::int as n from people where initials in ('NN', 'XX')")).rows[0].n, 1)
  how.done()
})

test('How to: just before Rules in the menu, the same 15 tasks for everyone, all closed, and the ones you open stay open (#88)', async () => {
  const tc = await signIn('TC'); assert.deepEqual(await tc.locator('.nav-link').allInnerTexts(), ['Calendar', 'Counts', 'My requests', 'History', 'How to', 'Rules', 'Settings'])
  await tab(tc, 'How to'); assert.equal(await tc.innerText('h1'), 'How to'); await see(tc, 'On a phone, the pages are under Menu.')
  const list = (name) => tc.getByRole('region', { name, exact: true }).locator('.task > summary').allInnerTexts()
  assert.deepEqual([...await list('For everyone'), ...await list('For schedulers')], TASKS.map((t) => `${t.n}. ${t.title}`)); assert.equal((await list('For everyone')).length, 10); assert.equal(TASKS.length, 15)
  const opened = () => tc.locator('.task[open] > summary').allInnerTexts()
  assert.deepEqual(await opened(), [], 'all closed'); await tc.locator('#how-vacation').click(); await tc.locator('#how-decide').focus(); await tc.keyboard.press('Enter') // by keyboard too
  assert.deepEqual(await opened(), ['3. Ask for vacation', '11. Approve or deny a request'], 'more than one at a time')
  await tab(tc, 'Counts'); await tab(tc, 'How to'); assert.deepEqual(await opened(), ['3. Ask for vacation', '11. Approve or deny a request']); await tc.locator('#how-vacation').click(); assert.deepEqual(await opened(), ['11. Approve or deny a request'])
  await whole(tc, 'how to')
})

// One task on the How to page, or in "First time here?": the step on screen, and its picture once it has loaded.
const onStep = (box) => box.locator('.step-nav span').innerText()
const shownPicture = async (box) => { const img = box.locator('.step-pic img'); await img.scrollIntoViewIfNeeded(); return img.evaluate(async (x) => { await x.decode(); return { file: x.currentSrc.split('/').pop(), alt: x.alt, wide: x.naturalWidth } }) }
const taskBox = (page, id) => page.locator('.task', { has: page.locator(`#how-${id}`) })
const bare = (t) => t.replace(/[*{}]/g, '')

test('How to: one step at a time with its own picture, by mouse and by keyboard, and only the picture on screen loads (#88) (phone)', async () => {
  for (const [width, screen] of [[1280, 'computer'], [PHONE, 'phone']]) {
    const jg = await signIn('JG', width); const loaded = []; jg.on('request', (r) => { if (r.url().includes('/how-to/')) loaded.push(r.url().split('/').pop()) })
    await tab(jg, 'How to'); await jg.waitForTimeout(300); assert.deepEqual(loaded, [], 'nothing loads while every task is closed')
    const { steps } = TASKS.find((t) => t.id === 'call'); const box = taskBox(jg, 'call'); await tap(jg.locator('#how-call'))
    const back = button(box, 'Back'), next = button(box, 'Next')
    for (const [i, s] of steps.entries()) {
      assert.equal(await onStep(box), `${i + 1} of 4`); assert.deepEqual(await box.locator('.step-says p').allInnerTexts(), saidIn(s).map(bare))
      const { wide, ...pic } = await shownPicture(box); assert.deepEqual(pic, { file: `call-${i + 1}-${screen}.webp`, alt: s.alt }); assert.ok(wide > 300)
      assert.equal(await back.getAttribute('aria-disabled'), String(i === 0)); assert.equal(await next.getAttribute('aria-disabled'), String(i === 3))
      if (i === 0) await tap(next); else if (i < 3) { await next.focus(); await jg.keyboard.press('Enter') }
    }
    assert.deepEqual([...new Set(loaded)], [1, 2, 3, 4].map((n) => `call-${n}-${screen}.webp`)) // and never the other screen's
    await jg.keyboard.press('Enter'); assert.equal(await onStep(box), '4 of 4', 'Next does nothing at the end'); assert.equal(await jg.evaluate(() => document.activeElement.innerText), 'Next', 'and keeps the keyboard there')
    await tap(back); assert.equal(await onStep(box), '3 of 4')
    const more = box.locator('.good-to-know'); assert.equal(await more.getAttribute('open'), null, 'closed at first'); await more.locator('summary').focus(); await jg.keyboard.press('Enter'); await more.getByText('Example:').waitFor()
    await tab(jg, 'Counts'); await tab(jg, 'How to'); assert.equal(await onStep(box), '3 of 4', 'still at the same step'); assert.equal(await more.getAttribute('open'), '', 'and still open'); await tour(jg, `how to - a step ${width}`)
  }
})

test('How to: every step of every task has a picture that opens, on a computer and on a phone (#88)', async () => {
  const jg = await signIn('JG')
  const broken = await jg.evaluate(async (files) => (await Promise.all(files.map(async (f) => { const i = new Image(); i.src = `/${f}`; return i.decode().then(() => null, () => f) }))).filter(Boolean),
    TASKS.flatMap((t) => t.steps.flatMap((_, i) => SCREENS.map((screen) => pictureOf(t.id, i + 1, screen)))))
  assert.deepEqual(broken, [])
})

test('How to: every "why" opens its own rule, and the task is still open on the way back, by the link or by the menu (#88)', async () => {
  const jg = await signIn('JG'); const inView = (id) => jg.locator(`#${id}`).evaluate((el) => { const { top, bottom } = el.getBoundingClientRect(); return top >= 0 && bottom <= innerHeight })
  const back = button(jg, 'Back to How to')
  for (const t of TASKS.filter((x) => x.why)) for (const id of t.why) {
    await tab(jg, 'How to'); const task = jg.locator('.task', { has: jg.locator(`#how-${t.id}`) }); if (await task.getAttribute('open') === null) { await task.locator(`#how-${t.id}`).click(); await task.locator('.good-to-know summary').click() }
    const link = task.locator('.task-why button').nth(t.why.indexOf(id)); const words = await link.innerText(); await link.click()
    assert.equal(await focusedId(jg), `rule-${id}`, `${t.title}: ${words}`); assert.ok(await inView(`rule-${id}`)); assert.equal(await jg.locator(`#rule-${id} > b`).innerText(), `${words}.`, 'the link is the name of the rule')
    assert.equal(await back.count(), 1); assert.equal(await jg.locator(`#rule-${id} .back-link`).count(), 1, 'next to that rule'); if (id === 'weekend') await tour(jg, 'how to - why')
    if (id === t.why[0]) { await back.click(); assert.equal(await focusedId(jg), `how-${t.id}`); assert.ok(await inView(`how-${t.id}`)) } else await tab(jg, 'How to')
    assert.equal(await task.getAttribute('open'), '', 'still open'); assert.equal(await task.locator('.good-to-know').getAttribute('open'), '', 'and so is Good to know')
  }
  await tab(jg, 'Rules'); await see(jg, 'A weekend is a package.'); assert.equal(await back.count(), 0, 'no way back for someone who came by the menu')
})

test('How to on a phone, at 390 and 360 px: every task open fits, is big enough for a thumb, and a "why" goes there and back (#88) (phone)', async () => {
  for (const width of [PHONE, SMALL]) {
    const page = await signIn(width === PHONE ? 'JG' : 'PC', width); await tab(page, 'How to'); await whole(page, `how to phone ${width}`); assert.equal(await sideways(page), 0)
    for (const t of TASKS) { await tap(page.locator(`#how-${t.id}`)); await taskBox(page, t.id).locator('.task-steps').waitFor(); const more = taskBox(page, t.id).locator('.good-to-know summary'); if (await more.count()) await tap(more) }
    assert.equal(await page.locator('.task[open]').count(), 15); assert.equal(await page.locator('.good-to-know[open]').count(), 13); assert.equal(await sideways(page), 0); assert.deepEqual(await short(page, '.main'), [])
    assert.deepEqual(await page.locator('summary').evaluateAll((l) => l.filter((x) => x.getBoundingClientRect().height < 43.5).map((x) => x.innerText)), [])
    assert.deepEqual(await page.locator('.task-steps, .step-pic img, .step-nav, .task-why button').evaluateAll((l) => l.filter((x) => { const box = x.closest('.card').getBoundingClientRect(), r = x.getBoundingClientRect(); return r.right > box.right || x.scrollWidth > x.clientWidth + 1 }).map((x) => x.innerText)), [], 'nothing sticks out of its card')
    for (const t of await page.locator('.task-steps').allInnerTexts()) assert.doesNotMatch(t, /[*{}]/, 'no stars or brackets from src/howTo.js')
    await whole(page, `how to phone ${width} open`, { scale: 'css' }) // all 15 pictures at an iPhone's sharpness are taller than a screenshot can be
    await tap(page.locator('.task', { has: page.locator('#how-change') }).getByRole('button', { name: 'You can give days back' })); assert.equal(await focusedId(page), 'rule-give-back')
    await tap(button(page, 'Back to How to')); assert.equal(await focusedId(page), 'how-change'); assert.equal(await page.locator('.task[open]').count(), 15)
  }
})

test('"First time here?" on the sign-in page: the first task, signed out, and nothing else from the app (#88) (phone)', async () => {
  for (const width of [1280, PHONE]) {
    const page = await openApp('nobody', width); const asked = []; page.on('request', (r) => { if (r.url().startsWith(supabase.url)) asked.push(r.url()) })
    const box = page.locator('.task'); assert.equal(await box.getAttribute('open'), null, 'closed at first'); await tap(page.getByText('First time here?')); await box.locator('.task-steps').waitFor() // the steps are drawn just after it opens
    const [first] = TASKS
    assert.deepEqual(await box.locator('.step-says p').allInnerTexts(), saidIn(first.steps[0]).map(bare)); assert.equal((await shownPicture(box)).file, `sign-in-1-${width === PHONE ? 'phone' : 'computer'}.webp`)
    const page1 = await page.innerText('body'); for (const t of TASKS.slice(1)) assert.ok(!page1.includes(t.title), t.title)
    assert.equal(await page.locator('.topbar, .nav, .cal, .task-why').count(), 0); assert.deepEqual(asked, [], 'nothing was asked of the database'); assert.equal(await sideways(page), 0); await whole(page, `sign in, first time here ${width}`)
    await tap(box.getByText('Good to know')); await see(page, bare(first.more[0].text).split('?')[1].trim()); await tap(button(box, 'Next')); assert.equal(await onStep(box), '2 of 4'); assert.equal(await button(page, 'Sign in').count(), 1, 'Next only turns the page, and never sends the form')
    await tap(button(page, 'Create an account')); await page.getByLabel('Your name').waitFor(); assert.equal(await box.getAttribute('open'), '', 'the steps stay open while they create the account'); assert.equal(await onStep(box), '2 of 4', 'at the same step')
    await tap(button(page, 'Back to sign in')); await tap(button(page, 'Forgot password?')); assert.equal(await box.count(), 0); await page.context().close()
  }
})

test('the menu fits on one line at 1280 px for a scheduler with a number on My requests and on Approvals (#88)', async () => {
  await asks('SC', 'call', '2027-04-21'); await confirmDays({ '2027-04-20': 'JG' }); await offerAs('JG', 'PD', ['2027-04-20'])
  const pd = await signIn('PD', 1280); await pd.locator('.nav .badge').nth(1).waitFor(); assert.equal(await pd.locator('.nav-link').count(), 8)
  const middles = await pd.locator('.brand, .nav-link, .whoami').evaluateAll((l) => l.map((x) => { const { top, bottom } = x.getBoundingClientRect(); return (top + bottom) / 2 }))
  assert.ok(Math.max(...middles) - Math.min(...middles) < 6, `all on one line: ${middles}`); assert.equal(await sideways(pd), 0); await tour(pd, 'menu 1280')
})

// ---------- The demo page (#96) ----------
// It's the built page, at the addresses netlify.toml gives it, with its own copy of the schedule inside. Anything it sends to
// another address than the site's is a problem, and so is a change to what the browser keeps for the site: a real sign-in is
// kept there. The database of these checks stands in for the real one, so nothing in it may change either.
const REAL = 'lfobqwivmhoqedqspiie' // the real project
const kept = (page) => page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))
const watched = (page) => page.on('request', (r) => { if (/^(http|ws)/.test(r.url()) && !r.url().startsWith(`${address}/`)) problems.push(`the demo sent something to ${r.url()}`) })
async function demoReady(page, who = 'JG') {
  await page.waitForSelector('.topbar', { timeout: 60_000 }); await isIn(page, who)
  await page.evaluate(() => { window.sameCopy = true }) // gone after a reload, which would start the demo over
}
const inBar = (page, name) => page.getByRole('region', { name: 'Practice copy' }).getByRole('button', { name, exact: true })
const isIn = async (page, who) => { await page.locator('.whoami b', { hasText: who }).waitFor({ state: 'attached' }).catch(() => {}); assert.equal(await inBar(page, who).getAttribute('aria-pressed'), 'true') }
async function beSomeone(page, who) {
  await tap(inBar(page, who)); await page.locator(`.practice button[aria-pressed=true]:text-is("${who}")`).waitFor(); await page.waitForSelector('.topbar')
  await openMenu(page); await page.locator('.whoami b', { hasText: who }).waitFor(); assert.ok(await page.evaluate(() => window.sameCopy), 'still the same copy')
  if (await page.locator('.menu-btn').count()) await tap(page.locator('.nav-link:has-text("Calendar")')) // which closes the menu
}

test('Try the demo on the sign-in page: opens signed in as JG on January 2027, whatever the date is, with everything in it (#96) (phone)', async () => {
  for (const [width, date] of [[1360, '2027-08-20'], [PHONE, '2026-12-28']]) {
    now = new Date(`${date}T12:00:00`)
    const page = await openApp('nobody', width); await see(page, 'Nothing in it is real. No account needed.'); if (width === PHONE) assert.equal(await page.locator('.try-demo a').evaluateAll((l) => l.filter((x) => x.getBoundingClientRect().height < 43.5).length), 0, 'big enough for a thumb'); await whole(page, `demo - sign in ${width}`)
    const before = await kept(page); watched(page)
    await tap(page.getByRole('link', { name: 'Try the demo' })); await see(page, 'Setting up the demo.'); await demoReady(page); assert.equal(page.url(), `${address}/demo/`)
    assert.equal(await page.innerText('h1'), 'January 2027'); assert.equal(await page.evaluate(() => new Date().toDateString()), 'Mon Jan 11 2027'); assert.equal(await sideways(page), 0); await whole(page, `demo - January ${width}`)
    await month(page, 'February 2027'); assert.match(await cell(page, '2027-02-18').innerText(), /SC[\s\S]*JG vac[\s\S]*TC vac/); await whole(page, `demo - February ${width}`)
    await month(page, 'March 2027'); await cell(page, '2027-03-09').locator('.chip.pending', { hasText: 'MW' }).waitFor(); await cell(page, '2027-03-31').locator('.chip.approved', { hasText: 'TC' }).waitFor()
    await tab(page, 'My requests'); for (const who of ['SC', 'TC']) await see(page, `You asked ${who} to take it`)
    await beSomeone(page, 'PC'); await month(page, 'March 2027'); await button(page, 'Continue building March').waitFor()
    await beSomeone(page, 'JG'); assert.equal(await kept(page), before, 'nothing is left in the browser')
    await page.context().close()
  }
})

test('the demo from start to finish, as it will be presented, next to a real sign-in in the same browser (#96)', async () => {
  const page = await signIn('SC') // stands in for a real sign-in
  const before = await kept(page); assert.match(before, /access_token/); const real = async () => (await db.query('select (select count(*)::int from requests) as r, (select count(*)::int from swaps) as s, (select count(*)::int from audit_log) as l')).rows[0]
  const had = await real()
  watched(page); await page.goto(`${address}/demo`); await demoReady(page); assert.equal(page.url(), `${address}/demo/`, 'the page adds the slash')

  // Two people want Tue Mar 9
  await month(page, 'March 2027'); await cell(page, '2027-03-09').locator('.dn').click(); await page.locator('.day-popup', { hasText: 'MW' }).waitFor(); await button(page, 'Request call').click(); await see(page, 'Call request sent'); await button(page, 'Done').click()
  await beSomeone(page, 'PC'); await tab(page, 'Approvals'); assert.equal(await shows(page).count(), 2); await shows(page).first().click(); await deciding(page).getByText('MW').first().waitFor()
  await button(deciding(page), 'Approve').click(); await outcome(page).locator('.ok').waitFor(); await page.getByRole('button', { name: /^Next: JG call Tue Mar 9/ }).click(); await deciding(page).getByText('JG').first().waitFor(); await button(deciding(page), 'Deny').click(); await outcome(page).getByText('Denied').waitFor(); await button(page, 'Done').click()
  await inBar(page, 'Emails').click(); const outbox = page.getByRole('region', { name: 'Emails the app would have sent' }); await outbox.locator('.email', { hasText: 'mw@test' }).filter({ hasText: 'approved' }).first().waitFor(); await outbox.locator('.email', { hasText: 'jg@test' }).filter({ hasText: 'denied' }).first().waitFor(); await button(outbox, 'Close').click()
  await beSomeone(page, 'MW'); await tab(page, 'My requests'); await see(page, 'Approved by PC')
  await month(page, 'March 2027'); await cell(page, '2027-03-10').locator('.dn').click(); await page.locator('.day-popup').getByText('post-call').first().waitFor(); await button(page, 'Close').click()

  // PC finishes March
  const cant = async (iso, all) => { await cell(page, iso).locator('.dn').click(); await page.locator('.day-popup .pick').first().waitFor(); for (const who of ['MW', 'PC', 'PD', 'JG', 'SC', 'TC']) if (who in all) assert.equal(await pick(page, who).isDisabled(), all[who], `${who} on ${iso}`) }
  await beSomeone(page, 'PC'); await build(page, 'March 2027')
  await cant('2027-03-10', { MW: true, PD: true, JG: false }); await pick(page, 'JG').click()
  await cant('2027-03-19', { JG: false }); await pick(page, 'JG').click()
  await cant('2027-03-26', { JG: true, PD: true, SC: true, TC: true, PC: false }); await tour(page, 'demo - who can take Mar 26'); await pick(page, 'PC').click()
  await see(page, 'ready to save'); await saveButton(page).click(); await button(page, 'Save and show everyone').click(); await page.locator('.build-bar').waitFor({ state: 'detached' }); await cell(page, '2027-03-01').getByText('PD').waitFor()
  for (let d = 1; d <= 31; d++) if (d !== 29) assert.match(await cell(page, `2027-03-${String(d).padStart(2, '0')}`).innerText(), /\b(JG|MW|PC|PD|SC|TC)\b/, `Mar ${d}`) // Mon Mar 29 goes with the Apr 2 weekend
  assert.match(await cell(page, '2027-04-01').innerText(), /PC/); assert.equal(await page.locator('.day:not(.out) .open-slot').count(), 1, 'every other day is filled'); await cell(page, '2027-03-09').locator('.dn').click(); await page.getByText('History of this day').click(); await see(page, 'JG asked for call')

  // One day offered to two people
  await beSomeone(page, 'SC'); await openOffer(page); await answerOffer(page, 'Confirm swap'); await button(page, 'Done').click()
  await beSomeone(page, 'TC'); await openOffer(page); await button(deciding(page), 'Confirm swap').click(); await see(page, 'The schedule changed')

  assert.equal(await kept(page), before, 'the real sign-in is as it was'); assert.deepEqual(await real(), had, 'and so is the real schedule')
  page.removeAllListeners('request'); await page.goto(address); await page.waitForSelector('.topbar'); assert.match(await page.innerText('.whoami'), /SC/, 'still signed in there')
})

test('every button in the purple bar works in the demo, and none of them starts it over (#96)', async () => {
  const page = await openApp('JG', 1360, '/demo/'); watched(page); await demoReady(page)
  for (const who of ['MW', 'PC', 'PD', 'SC', 'TC', 'JG']) await beSomeone(page, who)
  const outbox = page.getByRole('region', { name: 'Emails the app would have sent' })
  await inBar(page, "Send the 10th's reminder").click(); await outbox.locator('.email', { hasText: 'jg@test' }).filter({ hasText: 'March requests are due Mon Feb 15' }).first().waitFor() // February is finished, so there's nothing to remind anyone of
  await outbox.getByRole('link', { name: 'Open March on the calendar' }).first().click(); await see(page, 'March 2027'); assert.ok(await page.evaluate(() => window.sameCopy))
  await inBar(page, "Send the 15th's round-up").click(); await outbox.locator('.email', { hasText: 'pd@test' }).first().waitFor(); await button(outbox, 'Close').click()
  await inBar(page, 'Emails').click(); await outbox.locator('.email').first().waitFor(); await inBar(page, 'Phone calendar').click(); const phone = (who) => page.getByRole('region', { name: `${who}'s phone` })
  await phone('JG').getByText('Thu Feb 18, 2027 Vacation').waitFor(); assert.equal(await page.locator('.phones section').count(), 6); assert.equal(await page.locator('.phones .error').count(), 0); await tour(page, 'demo - phone calendar')
  await beSomeone(page, 'SC'); assert.equal(await page.locator('.phones').count(), 0, 'closed for the next person, as a reload does')
  await tab(page, 'How to'); await page.locator('#how-call').click(); assert.ok((await shownPicture(taskBox(page, 'call'))).wide > 300, 'its How to pictures are there')
  await button(page, 'Sign out').click(); await see(page, 'Forgot password?'); assert.equal(await page.getByText('Try the demo').count(), 0, 'no way into a second demo'); await inBar(page, 'JG').click(); await page.waitForSelector('.topbar')
})

test("the demo says so when it can't start, and it can't reach the real project even when told to (#96)", async () => {
  const page = await openApp('JG', 1360, '/demo/'); watched(page); await demoReady(page)
  page.removeAllListeners('request') // the browser stops this one before it leaves. If it didn't, openApp would call it a problem
  assert.equal(await page.evaluate((url) => fetch(url).then(() => 'sent', () => 'refused'), `https://${REAL}.supabase.co/rest/v1/people`), 'refused')
  await page.route(/\.wasm/, (r) => r.abort()); await page.reload(); await page.getByRole('alert').getByText("The demo couldn't start.").waitFor({ timeout: 60_000 })
})

test("the real app's files have nothing of the demo, and the demo's have no address but its own (#96)", () => {
  const code = (dir) => readdirSync(dir, { recursive: true }).filter((f) => /\.(js|html)$/.test(f)).map((f) => [f.replaceAll('\\', '/'), readFileSync(`${dir}/${f}`, 'utf8')])
  const all = code(built.dir), app = all.filter(([f]) => !f.startsWith('demo/')), demo = all.filter(([f]) => f.startsWith('demo/'))
  assert.ok(app.length && demo.some(([, text]) => /pglite/i.test(text))); for (const [f, text] of app) assert.doesNotMatch(text, /pglite|demo\.invalid|create table public/i, f)
  const count = (texts, what) => texts.reduce((n, text) => n + text.split(what).length - 1, 0)
  assert.equal(count(demo.map(([, text]) => text), PRETEND), 0, 'the address in the settings is not in it')
  const migrations = new URL('../supabase/migrations/', import.meta.url)
  assert.equal(count(demo.map(([, text]) => text), REAL), count(readdirSync(migrations).map((f) => readFileSync(new URL(f, migrations), 'utf8')), REAL), 'the real one is only in the migrations, where send_email names it, and nothing is ever sent there')
})
