// Opens the app in a real browser (Chrome or Edge, hidden) and clicks through it as several made-up people.
// Run with: npm run screens     Screenshots of each stage are saved in tests/screenshots.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { makeDatabase, PASSWORD, START } from './database.mjs'
import { startApi } from './stand-in-api.mjs'
import { check, equal, section, finish } from './report.mjs'

const APP_PORT = 5199
const API_PORT = 5198
const APP = `http://127.0.0.1:${APP_PORT}/`
const project = fileURLToPath(new URL('..', import.meta.url))
const shots = fileURLToPath(new URL('screenshots/', import.meta.url))
const vite = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url))
if (!existsSync(vite)) {
  console.error('The app isn\'t installed yet. Run "npm install" in the call-schedule folder, then try again.')
  process.exit(1)
}
mkdirSync(shots, { recursive: true })

// ---------- Start everything ----------
const db = await makeDatabase()
const api = await startApi(db, API_PORT)
const web = spawn(process.execPath, [vite, '--host', '127.0.0.1', '--port', String(APP_PORT), '--strictPort'], {
  cwd: project, stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, VITE_BASE: '/', VITE_SUPABASE_URL: `http://127.0.0.1:${API_PORT}`, VITE_SUPABASE_PUBLISHABLE_KEY: 'test' },
})
let browser

async function openBrowser() {
  for (const channel of ['chrome', 'msedge', undefined]) {
    try { return await chromium.launch({ channel }) } catch { /* try the next one */ }
  }
  throw new Error('No browser found. Install Chrome or Edge.')
}
async function waitForApp() {
  for (let i = 0; i < 60; i++) {
    if (web.exitCode !== null) throw new Error(`The app didn't start. Is something else using port ${APP_PORT}?`)
    try { if ((await fetch(APP)).ok) return } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error("The app didn't start.")
}

// ---------- Helpers ----------
const pageErrors = []
const liveCalls = []
async function open({ today = START, phone = false } = {}) {
  const context = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: 1400, height: 950 },
    isMobile: phone, hasTouch: phone, timezoneId: 'America/Chicago', locale: 'en-US',
  })
  // Safety net: the tests must never reach the live project.
  await context.route(/supabase\.(co|com)/, (route) => { liveCalls.push(route.request().url()); return route.abort() })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => pageErrors.push(e.message))
  await page.clock.setFixedTime(new Date(`${today}T18:00:00Z`))
  return page
}
async function signIn(page, who, password = PASSWORD) {
  await page.goto(APP)
  await page.getByLabel('Email').fill(`${who.toLowerCase()}@test.local`)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}
const button = (where, name) => where.getByRole('button', { name, exact: true })
const tab = (page, name) => page.locator('.nav-link', { hasText: name })
const popup = (page) => page.locator('.day-popup')
const card = (page, title) => page.locator('.card').filter({ has: page.locator('h2', { hasText: new RegExp(`^${title}$`) }) })
const month = (page) => page.locator('.month-title').first().innerText()
// A day box by its label, e.g. 'Saturday, Mar 6'
const day = (page, label) => page.locator(`.day:not(.out)[aria-label^="${label},"]`)
const colour = (chip) => chip.evaluate((e) => getComputedStyle(e).color)
const countsFor = async (page, who) => (await page.locator('.side tbody tr', { hasText: who }).innerText()).split(/\s+/)
const value = async (sql) => Object.values((await db.query(sql)).rows[0] ?? {})[0]
const onCall = (d) => value(`select initials from assignments a join people p on p.id = a.person_id where day = '${d}'`)
async function refresh(page) {
  await page.reload()
  await page.locator('.cal').waitFor()
}
async function goTo(page, name) {
  const at = (s) => new Date(`1 ${s}`).getTime()
  for (let i = 0; i < 36 && (await month(page)) !== name; i++) {
    await button(page, at(await month(page)) < at(name) ? 'Next month' : 'Previous month').click()
  }
}
async function group(title, run) {
  section(title)
  try { await run() } catch (e) { check(`${title}: stopped early`, false, e.message.split('\n').slice(0, 4).join(' ')) }
}

// ---------- Checks ----------
const on = {} // one open browser window per person
try {
  await waitForApp()
  browser = await openBrowser()

  await group('Signing in', async () => {
    const page = await open()
    await signIn(page, 'JG', 'wrong-password')
    equal('A wrong password gets a clear message', await page.getByRole('alert').innerText(), /don't match/)
    for (const who of ['JG', 'TC', 'PC', 'PD']) {
      on[who] = await open()
      await signIn(on[who], who)
      await on[who].locator('.cal').waitFor()
    }
    const tabs = async (who) => (await on[who].locator('.nav-link').allInnerTexts()).map((t) => t.replace(/\d+/, '').trim())
    equal('A call taker sees no scheduler pages', await tabs('JG'), ['Calendar', 'Counts', 'My requests', 'Settings'])
    equal('PC sees Approvals and Enter schedule', await tabs('PC'), ['Calendar', 'Counts', 'My requests', 'Approvals', 'Enter schedule', 'Settings'])
    equal('PD sees Approvals', await tabs('PD'), ['Calendar', 'Counts', 'My requests', 'Approvals', 'Settings'])
    for (const [who, n] of [['JG', 3], ['PC', 6]]) {
      await tab(on[who], 'Settings').click()
      equal(`${who} sees ${n} email choices`, await on[who].locator('.checks input').count(), n)
      await tab(on[who], 'Calendar').click()
    }
  })

  await group('Calendar', async () => {
    equal('Opens on the current month (Dec 16)', await month(on.JG), 'December 2026', 25)
    const early = await open({ today: '2027-03-10' })
    await signIn(early, 'JG')
    await early.locator('.cal').waitFor()
    equal('Opens on the current month (Mar 10)', await month(early), 'March 2027', 25)
    const page = on.JG
    await goTo(page, 'December 2026')
    await button(page, 'Next month').click()
    equal('Next month goes from December to January', await month(page), 'January 2027')
    await button(page, 'Previous month').click()
    equal('Previous month goes back', await month(page), 'December 2026')
    await goTo(page, 'January 2027')
    equal('The call taker is at the top of the box', await day(page, 'Friday, Jan 1').locator('.who').innerText(), 'JG')
    check('Days from other months are greyed out', (await page.locator('.day.out').count()) > 0)
    for (const [m, d, name] of [['June 2027', 'Friday, Jun 18', /Juneteenth/], ['July 2027', 'Monday, Jul 5', /Independence/],
      ['December 2027', 'Friday, Dec 24', /Christmas/], ['December 2027', 'Friday, Dec 31', /New Year/]]) {
      await goTo(page, m)
      equal(`Holiday marked on ${d}`, await day(page, d).locator('.hol').innerText(), name)
    }
  })

  await group('Making and deleting requests', async () => {
    const page = on.JG
    const pop = popup(page)
    await goTo(page, 'March 2027')
    await day(page, 'Saturday, Mar 6').click()
    check('A weekend shows which days the package covers', await pop.getByText('covers Mon Mar 1, Fri Mar 5 – Sun Mar 7, Thu Mar 11').waitFor().then(() => true))
    const [box, over] = [await day(page, 'Saturday, Mar 6').boundingBox(), await pop.boundingBox()]
    check('The pop-up is beside the day, not over it', over.x >= box.x + box.width || over.x + over.width <= box.x)
    await pop.getByLabel('Note (optional)').fill('birthday')
    await button(pop, 'Request call').click()
    await pop.getByText('Call request sent').waitFor()
    for (const d of ['Monday, Mar 1', 'Friday, Mar 5', 'Saturday, Mar 6', 'Sunday, Mar 7', 'Thursday, Mar 11']) {
      equal(`It shows straight away on ${d}`, await day(page, d).locator('.chips').innerText(), /JG call/)
    }
    equal('A pending request is red', await colour(day(page, 'Monday, Mar 1').locator('.chip')), 'rgb(138, 28, 18)')
    await page.screenshot({ path: `${shots}1-request.png` })
    await button(pop, 'Delete request').click()
    check('Deleting lists the days and asks first', await pop.getByText('It covers 5 days').isVisible())
    await button(pop, 'Delete all 5 days').click()
    await pop.getByText('Request deleted.').waitFor()
    equal('It leaves the calendar', await page.locator('.chip', { hasText: 'JG' }).count(), 0)

    await button(pop, 'Request call').click()
    await pop.getByText('Call request sent').waitFor()
    await button(pop, 'Done').click()
    for (const d of ['Saturday, Mar 20', 'Tuesday, Mar 16']) {
      await day(page, d).click()
      await button(pop, 'Request no call').click()
      await pop.getByText('No-call request sent').waitFor()
      await button(pop, 'Done').click()
    }
    await tab(page, 'My requests').click()
    const line = page.locator('.req-line', { hasText: 'Tue Mar 16' })
    await button(line, 'Delete request').click()
    await line.getByText('Withdrawn').waitFor()
    check('A request can be deleted from My requests', true)
    await page.getByLabel('First day off').fill('2027-04-12')
    await page.getByLabel('Last day off').fill('2027-04-16')
    check('The vacation form shows the weekends it blocks', await page.getByText('keep you off call on Fri Apr 9 – Sun Apr 11, Sat Apr 17 – Sun Apr 18').isVisible())
    await button(page, 'Send request').click()
    await page.getByText('Vacation request sent').waitFor()
    await tab(page, 'Calendar').click()
  })

  await group('Approving', async () => {
    const pc = on.PC
    await refresh(pc)
    equal('PC sees how many are waiting', await tab(pc, 'Approvals').locator('.badge').innerText(), '2')
    const before = (await countsFor(pc, 'JG')).at(-1)
    await tab(pc, 'Approvals').click()
    await pc.screenshot({ path: `${shots}2-approvals.png`, fullPage: true })
    equal("The vacation isn't in PC's list", await card(pc, 'JG · vacation').count(), 0)
    for (const title of ['JG · call', 'JG · no call']) {
      await button(card(pc, title), 'Approve').click()
      await card(pc, title).waitFor({ state: 'detached' })
    }
    await tab(pc, 'Calendar').click()
    await goTo(pc, 'March 2027')
    equal('Approved call is green', await colour(day(pc, 'Saturday, Mar 6').locator('.chip')), 'rgb(20, 83, 45)')
    equal('Approved no call is purple', await colour(day(pc, 'Saturday, Mar 20').locator('.chip')), 'rgb(71, 35, 127)')
    equal('It is on the schedule', await day(pc, 'Saturday, Mar 6').locator('.who').innerText(), 'JG')
    equal('The counts go up straight away', Number((await countsFor(pc, 'JG')).at(-1)), Number(before) + 5)

    const pd = on.PD
    await refresh(pd)
    await tab(pd, 'Approvals').click()
    await button(card(pd, 'JG · vacation'), 'Approve').click()
    await pd.getByText('Nothing is waiting for you').waitFor()
    await tab(pd, 'Calendar').click()
    await goTo(pd, 'April 2027')
    equal('Vacation shows at the bottom of the box', await day(pd, 'Wednesday, Apr 14').locator('.vac').innerText(), /JG/)
    await day(pd, 'Saturday, Apr 10').click()
    check('A weekend blocked by vacation says so', await popup(pd).getByText('weekend blocked by vacation').isVisible())
  })

  await group('Swapping', async () => {
    const jg = on.JG
    await refresh(jg)
    await goTo(jg, 'March 2027')
    await day(jg, 'Saturday, Mar 6').click()
    check('Approved call offers "Ask to withdraw"', await button(popup(jg), 'Ask to withdraw').isVisible())
    await popup(jg).getByLabel('Swap with').selectOption({ label: 'TC' })
    await button(popup(jg), 'Offer swap').click()
    await popup(jg).getByText('Swap offered to TC').waitFor()
    const tc = on.TC
    await refresh(tc)
    equal('The menu shows TC a swap is waiting', await tab(tc, 'My requests').locator('.badge').count(), 1, 29)
    await tab(tc, 'My requests').click()
    await button(tc, 'Confirm swap').click()
    await button(tc, 'Confirm swap').waitFor({ state: 'detached' })
    await tab(tc, 'Calendar').click()
    await goTo(tc, 'March 2027')
    const box = day(tc, 'Saturday, Mar 6')
    equal('The day shows TC once they confirm', await box.locator('.who').innerText(), 'TC')
    check('The old "JG call" tag is gone', !(await box.innerText()).includes('JG call'), 'the box still says "JG call"', 26)
    equal('The days JG kept still show it', await day(tc, 'Sunday, Mar 7').locator('.chips').innerText(), /JG call/)
    equal('The weekend splits 0.67 and 0.33', [(await countsFor(tc, 'JG'))[2], (await countsFor(tc, 'TC'))[2]], ['1.67', '2.33'])
    await tc.screenshot({ path: `${shots}3-after-swap.png` })
    await refresh(on.PC)
    await tab(on.PC, 'Approvals').click()
    check('PC sees a record of the swap', await on.PC.getByText('TC took Sat Mar 6 from JG').isVisible())
    await tab(on.PC, 'Calendar').click()
  })

  await group('New accounts', async () => {
    const page = await open()
    await page.goto(APP)
    await button(page, 'Create an account').click()
    await page.getByLabel('Your name').fill('New Person')
    await page.getByLabel('Initials you go by').fill('nn')
    await page.getByLabel('Email for messages').fill('nn@test.local')
    await page.getByLabel('Password').fill(PASSWORD)
    await button(page, 'Create account').click()
    await page.getByText('Almost done').waitFor()
    await signIn(page, 'NN')
    await page.getByText('waiting for PC or PD').waitFor()
    check('A new account waits for approval', true)
    await refresh(on.PD)
    await tab(on.PD, 'Approvals').click()
    const request = on.PD.locator('.card', { hasText: 'New Person' })
    await button(request, 'Approve').click()
    await request.waitFor({ state: 'detached' })
    await button(page, 'Check again').click()
    await page.locator('.cal').waitFor()
    equal('Then it gets in, with its initials', await page.locator('.whoami').innerText(), /NN/)
    await button(page, 'Sign out').click()
    check('Signing out goes back to the sign-in page', await button(page, 'Sign in').waitFor().then(() => true))
  })

  await group('Holiday sign-up', async () => {
    const tc = on.TC
    await refresh(tc)
    await goTo(tc, 'November 2027')
    await day(tc, 'Thursday, Nov 25').click()
    check('Thanksgiving shows its whole package', await popup(tc).getByText('covers Mon Nov 22, Thu Nov 25 – Sun Nov 28, Thu Dec 2').waitFor().then(() => true))
    await button(popup(tc), 'Request call').click()
    await popup(tc).getByText('Call request sent').waitFor()
    await refresh(on.PC)
    await tab(on.PC, 'Approvals').click()
    await button(card(on.PC, 'TC · call'), 'Approve').click()
    await card(on.PC, 'TC · call').waitFor({ state: 'detached' })
    equal('Approving it fills the schedule', [await onCall('2027-11-22'), await onCall('2027-11-25'), await onCall('2027-12-02')], ['TC', 'TC', 'TC'])
  })

  await group('Entering a month', async () => {
    const pc = on.PC
    await tab(pc, 'Enter schedule').click()
    const save = async (text, n) => {
      await pc.getByLabel('Schedule').fill(text)
      await button(pc, `Save ${n} days`).click()
      await pc.locator('div.ok, [role=alert]').first().waitFor()
      return pc.locator('.card').innerText()
    }
    equal('A month can be pasted in', await save('May 11 (Tue): SC\nMay 12 (Wed): MW', 2), /Saved 2 days/)
    const said = await save('Apr 10 (Sat): JG\nApr 14 (Wed): JG', 2)
    check("Days JG is off are refused, and PC sees which ones", !/Saved/.test(said) && /JG/.test(said) && /Apr 10/.test(said) && /Apr 14/.test(said), 'the app saved them', 22)
    equal('...and nothing is saved', [await onCall('2027-04-10') ?? null, await onCall('2027-04-14') ?? null], [null, null], 22)
    await pc.screenshot({ path: `${shots}4-enter-month.png` })
  })

  await group('On a phone', async () => {
    const page = await open({ phone: true })
    await signIn(page, 'PC')
    await page.locator('.cal').waitFor()
    await goTo(page, 'March 2027')
    const size = await page.evaluate(() => [document.querySelector('.cal').offsetWidth, document.querySelector('.cal-wrap').clientWidth])
    check("The calendar doesn't scroll sideways", size[0] <= size[1], `it is ${size[0]} wide in a space of ${size[1]}`, 11)
    await page.screenshot({ path: `${shots}5-phone.png` })
    await day(page, 'Tuesday, Mar 30').click()
    await page.waitForTimeout(800) // let the panel finish sliding up
    const [box, sheet] = [await day(page, 'Tuesday, Mar 30').boundingBox(), await popup(page).boundingBox()]
    check('The panel slides up from the bottom, with the day still visible', box.y + box.height <= sheet.y + 1)
  })

  await group('After the deadline', async () => {
    await db.query(`update test.clock set today = '2027-03-20'`)
    const page = await open({ today: '2027-03-20' })
    await signIn(page, 'SC')
    await page.locator('.cal').waitFor()
    const canAsk = async (m, d) => {
      await goTo(page, m)
      await day(page, d).click()
      await popup(page).getByText(/Requests for this month/).first().waitFor()
      const yes = await button(popup(page), 'Request call').isVisible()
      await page.keyboard.press('Escape')
      return yes
    }
    equal('April is closed on Mar 20', await canAsk('April 2027', 'Wednesday, Apr 7'), false)
    equal('May is open', await canAsk('May 2027', 'Wednesday, May 5'), true)
    await goTo(page, 'May 2027')
    await day(page, 'Saturday, May 1').click()
    await page.waitForTimeout(500)
    equal('Sat May 1 is closed, because its Friday is Apr 30', await button(popup(page), 'Request call').isVisible(), false, 24)
    await page.screenshot({ path: `${shots}6-may-1.png` })
  })

  section('Throughout')
  equal('No errors on any page', pageErrors, [])
  equal('The live project was never contacted', liveCalls, [])
} catch (e) {
  check('The screen test could not run', false, e.message)
} finally {
  await browser?.close()
  web.kill()
  api.closeAllConnections()
  api.close()
  await db.close()
}
finish()
