// Takes the pictures on the How to page (#88): npm run pictures
// Only some tasks, by their id in src/howTo.js:  npm run pictures -- call vacation
// Run it after changing a screen or a step, then look at each picture that changed before you commit it.
//
// It walks through every task in a throwaway copy of the schedule, on a computer and on a phone, as people with made-up
// initials. At each step it puts an orange ring around what to click and saves public/how-to/<task>-<step>-<screen>.webp.
// A name from a step that isn't on the screen stops it. tests/support/how-to-pictures.json keeps the names that were in each
// step, so a check can tell when a step has changed and its picture hasn't.
// If a task stops, SHOW_FAILED=<folder> saves what was on the screen then.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium, devices } from 'playwright-core'
import { createServer } from 'vite'
import { callAs, openDatabase } from '../tests/support/database.js'
import { fillMonth } from '../tests/support/fill.js'
import { startSupabase } from '../tests/support/supabase-server.js'
import { namesIn, pictureOf, saidIn, SCREENS, TASKS } from '../src/howTo.js'

delete process.env.TEST_DATABASE_URL // always the built-in database
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url))
const TAKEN = root('tests/support/how-to-pictures.json')
// The people of the starting schedule, and who they are in the pictures: three call takers, a scheduler, the chair and an admin.
const MADE_UP = { JG: 'AA', SC: 'BB', TC: 'CC', PC: 'DD', PD: 'EE', MW: 'FF' }
const WEEKEND = ['2027-05-10', '2027-05-14', '2027-05-15', '2027-05-16', '2027-05-20'] // the one in the page's examples
const VACATION = ['2027-06-07', '2027-06-08', '2027-06-09', '2027-06-10', '2027-06-11']

let db, page, phone, task, taken

// ---------- Setting up, straight in the database, before anyone signs in ----------
const one = async (sql, args) => (await db.query(sql, args)).rows[0]
async function doAs(who, fn, args) {
  const { auth_user_id: user } = await one('select auth_user_id from people where initials = $1', [who])
  await db.exec('begin'); const got = await callAs(db, user, fn, args); await db.exec('commit')
  return got
}
const asks = (who, type, days) => doAs(who, 'submit_request', { p_type: type, ...(type === 'vacation' ? { p_days: days } : { p_start: days[0] }) })
const decides = (id, yes = true) => doAs('PC', 'decide_request', { p_id: id, p_approve: yes })
const onCall = async (who, days) => {
  for (const d of days) await db.query("insert into assignments (day, person_id, source) select $1, id, 'confirmed' from people where initials = $2 on conflict (day) do update set person_id = excluded.person_id, source = 'confirmed'", [d, who])
  await noNews()
}
// Setting up isn't news, so it doesn't count on My requests.
const noNews = () => db.query('update entries_start set after_id = (select coalesce(max(id), 0) from audit_log)')
const offers = async (from, to, give, take = []) => doAs(from, 'propose_swap', { p_to: (await one('select id from people where initials = $1', [to])).id, p_give: give, p_take: take })

// The database writes down the real time. So move whatever just happened to the day before the picture's day, 47 minutes apart.
// Then the times fit the month on screen, and taking a picture again gives the same one.
let clock
async function pretendTimes() {
  const columns = (await db.query("select c.table_name as t, c.column_name as c from information_schema.columns c join information_schema.tables using (table_schema, table_name) where table_schema = 'public' and table_type = 'BASE TABLE' and data_type = 'timestamp with time zone'")).rows
  const recent = "between now() - interval '1 hour' and now() + interval '1 minute'"
  const times = (await db.query(`select distinct x::text as x from (${columns.map(({ t, c }) => `select ${c} as x from public.${t} where ${c} ${recent}`).join(' union all ')}) all_of_them order by x`)).rows
  await db.exec("set session_replication_role = 'replica'") // or each of these would go in the history too
  for (const { x } of times) {
    clock = new Date(clock.getTime() + 47 * 60_000)
    for (const { t, c } of columns) await db.query(`update public.${t} set ${c} = $1 where ${c} = $2`, [clock.toISOString(), x])
  }
  await db.exec("set session_replication_role = 'origin'")
}

// ---------- What people do ----------
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (locator) => phone ? locator.tap() : locator.click()
const see = (text) => page.getByText(text).first().waitFor()
const popup = () => page.locator('.day-popup')
const cell = (iso) => page.locator(`.day[data-day="${iso}"]`)
const chip = (iso) => cell(iso).locator('.chip').first()
const theMonth = () => page.locator('h1')
const nextMonth = () => page.locator('[aria-label="Next month"]')
async function signIn(who) {
  await page.fill('input[type=email]', `${MADE_UP[who].toLowerCase()}@example.com`); await page.fill('input[type=password]', 'made-up-too')
  await page.keyboard.press('Enter'); await page.locator('.topbar').waitFor()
}
const menuLink = (name) => page.locator(`.nav-link:has-text("${name}")`)
const openMenu = async () => { if (phone && await page.locator('.menu-btn').getAttribute('aria-expanded') === 'false') await click(page.locator('.menu-btn')) }
async function open(name) { await openMenu(); await click(menuLink(name)); await page.evaluate(() => window.scrollTo(0, 0)) }
async function month(name) { while (await theMonth().innerText() !== name) await click(nextMonth()) }
const openDay = async (iso) => { await click(cell(iso).locator('.dn')); await popup().waitFor() }
const done = async () => { await click(button('Done')); await popup().waitFor({ state: 'detached' }) }

// ---------- The pictures ----------
// The button, heading or choice with exactly this name.
async function named(name) {
  const names = saidIn(task.steps[shot.step - 1]).flatMap(namesIn).map((n) => new RegExp(`^${n.split(/\{[^}]*\}/).map((t) => t.replace(/[.*+?^$()|[\]\\]/g, '\\$&')).join('.*')}$`))
  if (!names.some((n) => n.test(name))) throw new Error(`${task.id} ${shot.step}: "${name}" isn't one of the names in its step.`)
  const found = await page.waitForFunction((want) => {
    const says = (el, skip) => { const copy = el.cloneNode(true); for (const x of copy.querySelectorAll(skip)) x.remove(); return copy.textContent.replace(/\s+/g, ' ').trim() }
    return [...document.querySelectorAll('button, summary, label, h2, h3')].find((el) => el.getClientRects().length && ['.sr', '.sr, [aria-hidden]'].some((skip) => says(el, skip) === want))
  }, name).catch(() => { throw new Error(`${task.id} ${shot.step}: there's no "${name}" on the screen.`) })
  return found.asElement()
}
const around = (boxes) => {
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y))
  return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x, height: Math.max(...boxes.map((b) => b.y + b.height)) - y }
}
// Around the words of a heading or a line, which is as wide as the page, and around all of a button, a tag or a day.
const ringBox = (el) => el.evaluate((e) => {
  const words = document.createRange(); words.selectNodeContents(e)
  const { x, y, width, height } = (e.matches('h1, h2, h3, p, ul, label, .todo, .progress, .line-steps, .line-days') ? words : e).getBoundingClientRect()
  return { x, y, width, height }
})
// `rings` are names from the step, or places on the page; a list of places gets one ring. On a computer the picture is `of` those places (the rings if there
// are none), with some of the screen around them; `tight` leaves the rest out, and `month` is the month's name and its days. On a phone it's as wide as the phone.
async function shot(step, rings, { of = [], tight = false, month = false } = {}) {
  shot.step = step
  const ringed = [] // each one is a list: a few places next to each other share a ring
  for (const r of rings) ringed.push(await Promise.all([r].flat().map((x) => typeof x === 'string' ? named(x) : x.elementHandle())))
  const flat = ringed.flat()
  await flat.at(-1).scrollIntoViewIfNeeded(); await flat[0].scrollIntoViewIfNeeded()
  await flat[0].evaluate((e) => { if (e.closest('.day-popup')) e.scrollIntoView({ block: 'center' }) }) // so there's room for its ring
  await page.evaluate(() => document.activeElement?.blur()); await page.mouse.move(0, 0); await page.waitForTimeout(250)
  const boxes = await Promise.all(ringed.map(async (list) => around(await Promise.all(list.map(ringBox)))))
  const { width: wide, height: high } = page.viewportSize()
  const frame = around([...boxes, ...await Promise.all([...of, ...(month ? [theMonth(), page.locator('.cal')] : [])].map((l) => l.boundingBox()))])
  const inner = around(boxes)
  // With a margin, no smaller than `least` or bigger than `most`, and inside the screen. If it's too big, it starts where the
  // place starts, as long as the rings are in it. Otherwise they're in the middle.
  const fit = (from, size, ringFrom, ringSize, least, most, all) => {
    const s = Math.min(Math.max(size + 28, least), most, all)
    const start = size + 28 <= most ? from + size / 2 - s / 2
      : ringFrom + ringSize + 10 <= from - 14 + s ? from - 14
      : Math.min(ringFrom + ringSize / 2 - s / 2, from + size + 14 - s)
    return [Math.min(Math.max(start, 0), all - s), s]
  }
  const [x, width] = phone ? [0, wide] : fit(frame.x, frame.width, inner.x, inner.width, tight ? 0 : 700, 960, wide)
  const [y, height] = fit(frame.y, frame.height, inner.y, inner.height, phone ? 480 : tight ? 0 : 440, phone ? 480 : month ? 620 : 520, high)
  for (const b of boxes) if (b.y < y - 1 || b.y + b.height > y + height + 1) throw new Error(`${task.id} ${step}: a ring doesn't fit in the picture.`)
  await page.evaluate((all) => { for (const b of all) {
    const ring = document.createElement('div'); ring.className = 'picture-ring'
    ring.style.cssText = `position:fixed;left:${b.x - 5}px;top:${b.y - 5}px;width:${b.width + 10}px;height:${b.height + 10}px;box-sizing:border-box;border:3px solid #d9480f;border-radius:10px;box-shadow:0 0 0 4px rgba(217,72,15,.22);z-index:99999;pointer-events:none`
    document.body.append(ring)
  } }, boxes)
  const png = await page.screenshot({ clip: { x, y, width, height }, animations: 'disabled', caret: 'hide' })
  await page.evaluate(() => { for (const r of document.querySelectorAll('.picture-ring')) r.remove() })
  // Chrome makes the picture smaller: a WebP is about a third of a PNG.
  const webp = await tools.evaluate(async (data) => {
    const image = new Image(); image.src = data; await image.decode()
    const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height }); canvas.getContext('2d').drawImage(image, 0, 0)
    return canvas.toDataURL('image/webp', 0.82).split(',')[1]
  }, `data:image/png;base64,${png.toString('base64')}`)
  writeFileSync(root(`public/${pictureOf(task.id, step, phone ? 'phone' : 'computer')}`), Buffer.from(webp, 'base64'))
  taken.push(step)
}

// ---------- Each task: `before` is set up with the real names, and `walk` goes through its steps ----------
const WALKS = {
  'sign-in': { walk: async ({ address }) => {
    const card = [page.locator('.login')], look = { of: card, tight: true }
    await shot(1, ['Create an account'], look)
    await click(button('Create an account')); await page.getByLabel('Your name').fill('New Person'); await page.getByLabel('Initials you go by').fill('NP'); await page.getByLabel('Email for messages').fill('new.person@example.com'); await page.getByLabel('Password').fill('12345678')
    await shot(2, ['Create account'], look)
    await click(button('Create account')); await see('Look for an email from Anesthesia Schedule')
    await page.goto(`${address}/?token_hash=from-the-email&type=email`); await button('Confirm my email').waitFor()
    await shot(3, ['Confirm my email'], look)
    await click(button('Confirm my email')); await page.fill('input[type=email]', 'new.person@example.com'); await page.fill('input[type=password]', '12345678'); await page.keyboard.press('Enter')
    await see('waiting for a scheduler to approve it'); await shot(4, [page.getByText('waiting for a scheduler to approve it').first()], look)
  } },
  call: { walk: async () => {
    await signIn('JG'); await month('May 2027')
    await shot(1, [cell('2027-05-14'), nextMonth()], { month: true })
    await openDay('2027-05-14'); await shot(2, [page.getByText('A call request here covers')], { of: [popup()] })
    await shot(3, ['Request call', 'Request no call'], { of: [popup()] })
    await click(button('Request call')); await see('Call request sent'); await done()
    await shot(4, [chip('2027-05-10'), ['2027-05-14', '2027-05-15'].map(chip), chip('2027-05-16'), chip('2027-05-20')], { month: true })
  } },
  vacation: { walk: async () => {
    await signIn('JG'); await month('June 2027'); await openDay('2027-06-07')
    await shot(1, [cell('2027-06-07'), 'Request vacation'])
    await click(button('Request vacation')); for (const d of VACATION.slice(1)) await click(cell(d).locator('.dn'))
    await shot(2, [VACATION.map(cell)], { month: true })
    const card = page.locator('.vac-card')
    await shot(3, [card.locator('p').nth(0), card.locator('p').nth(1)], { of: [card] })
    await shot(4, ['Send 5 days'], { of: [card] })
    await click(button('Send 5 days')); await see('Vacation request sent for'); await done()
    await shot(5, [VACATION.map(chip)], { month: true })
  } },
  change: {
    before: async () => { await asks('JG', 'no_call', ['2027-05-04']); await decides(await asks('JG', 'call', ['2027-05-26'])); await decides(await asks('JG', 'vacation', VACATION)) },
    walk: async () => {
      await signIn('JG'); await open('My requests'); await page.locator('.mine-line').nth(2).waitFor()
      await shot(1, [0, 1, 2].map((i) => page.locator('.mine-line').nth(i).locator('.line-days')), { of: [page.locator('h1')] })
      await shot(2, ['Delete request'], { of: [page.locator('h1'), page.locator('.mine-line').first()] })
      await open('Calendar'); await month('May 2027'); await openDay('2027-05-26'); await shot(3, ['Ask to withdraw'], { of: [popup()] })
      await click(button('Close')); await month('June 2027'); await openDay('2027-06-11'); await shot(4, ['Give back Fri Jun 11', 'Give back all 5 days'], { of: [popup()] })
      await click(button('Give back all 5 days')); await see('Give back Mon Jun 7'); await shot(5, [page.locator('.confirm .danger'), 'Keep it'], { of: [popup()] })
    } },
  give: { before: () => onCall('JG', WEEKEND), walk: async () => {
    await signIn('JG'); await month('May 2027'); await openDay('2027-05-15'); await page.selectOption('.swap-box select', { label: 'BB' })
    await shot(1, [page.locator('.swap-box select')], { of: [popup()] })
    await shot(2, [popup().locator('.radios').first()], { of: [popup()] })
    await click(popup().locator('.radios label', { hasText: /^ ?Just / }))
    await shot(3, ['Give it away', "Trade for one of BB's days"], { of: [popup()] })
    await click(popup().getByLabel('Give it away')); await shot(4, ['Ask BB to take it'], { of: [popup()] })
    await click(button('Ask BB to take it')); await see('Asked BB to take Sat May 15.')
    await pretendTimes(); await page.reload(); await page.locator('.topbar').waitFor(); await open('My requests'); await page.locator('.mine-line').first().waitFor(); await shot(5, [page.getByText('Waiting for BB').first()], { of: [page.locator('h1'), page.locator('.mine-line').first()] })
  } },
  get: { before: async () => { await onCall('SC', WEEKEND); await onCall('JG', ['2027-06-02']) }, walk: async () => {
    await signIn('JG'); await month('May 2027'); await openDay('2027-05-15')
    await shot(1, ['Swap with BB'], { of: [popup()] })
    await shot(2, [popup().locator('.radios').first()], { of: [popup()] })
    await click(popup().locator('.radios label', { hasText: /^ ?Just Sat/ }))
    await shot(3, ['Just ask for it', 'Trade: offer one of my days in return'], { of: [popup()] })
    await click(popup().getByLabel('Just ask for it')); await shot(4, ['Ask BB for it'], { of: [popup()] })
  } },
  answer: { before: async () => { await onCall('SC', ['2027-05-19']); await offers('SC', 'JG', ['2027-05-19']) }, walk: async () => {
    await signIn('JG'); await page.locator('.nav-link .badge, .menu-btn .badge').first().waitFor(); await openMenu()
    await shot(1, [menuLink('My requests')], { of: [page.locator('.brand')] })
    await open('My requests'); await shot(2, ['Show on calendar'], { of: [page.locator('h1'), page.locator('.mine-line').first()] })
    await click(page.getByRole('button', { name: /^Show .+ on the calendar$/ })); await popup().locator('.decide').waitFor()
    await shot(3, [popup().locator('.decide h3, .decide p').nth(1)], { of: [popup()] })
    await shot(4, ['Confirm swap', 'Decline'], { of: [popup()] })
  } },
  follow: { before: async () => { await decides(await asks('JG', 'call', ['2027-05-26']), false); await asks('JG', 'no_call', ['2027-06-02']) }, walk: async () => {
    await signIn('JG'); await open('My requests'); const line = page.locator('.mine-line', { hasText: 'Wed May 26' }); await line.waitFor()
    await shot(1, ['Current'], { of: [page.locator('.mine-line').first()] })
    await shot(2, [line.locator('.line-steps')], { of: [page.locator('h1'), line] })
    await shot(3, ['Acknowledge'], { of: [page.locator('h1'), line] })
    await click(button('Acknowledge')); await line.waitFor({ state: 'detached' }); await pretendTimes(); await page.reload(); await page.locator('.topbar').waitFor(); await open('My requests')
    const history = page.locator('.mine-fold'); await click(history); await line.waitFor(); await shot(4, [history], { of: [page.locator('h1'), line] })
  } },
  phone: { walk: async () => {
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } }))
    await signIn('JG'); await open('Settings'); const card = page.locator('.card', { hasText: 'Calendar on your phone' })
    await shot(1, ['Calendar on your phone'], { of: [button('Make my link')] })
    await click(button('Make my link')); await see('Your link is ready.')
    await card.locator('.link-row input').evaluate((i) => { i.value = 'https://call.orangeteelabs.com/your-private-link' }) // not this copy's own
    await shot(2, ['Copy'], { of: [page.getByText('Your link is ready.').first()] })
    await click(card.locator('summary').first()); await shot(3, ['Add it to iPhone', 'Add it to Google Calendar', 'Add it to Outlook'])
  } },
  emails: { walk: async () => {
    await signIn('JG'); await open('Settings'); const box = page.getByText("Swaps I'm part of")
    await shot(1, ['Email notifications'], { of: [page.locator('h1'), box] })
    await click(box); await see('Saved.'); await shot(2, [box])
    await shot(3, [page.getByText('Let people reply to my emails')], { of: [page.getByRole('heading', { name: 'Replies' })] })
  } },
  decide: { before: async () => { await asks('JG', 'call', ['2027-05-26']); await asks('SC', 'no_call', ['2027-06-02']) }, walk: async () => {
    await signIn('PC'); await open('Approvals'); const show = page.getByRole('button', { name: /^Show .+ on the calendar$/ })
    await shot(1, ['Show on calendar'], { of: [page.locator('h1'), show.nth(1)] })
    await click(show.first()); await popup().locator('.decide').waitFor()
    await shot(2, [[popup().getByText('Fits the rules.'), popup().locator('.counts-change')]], { of: [popup()] })
    await shot(3, ['Approve', 'Deny'], { of: [popup()] })
    await click(button('Approve')); await page.locator('.day-popup .result.top .ok').waitFor()
    await shot(4, [popup().getByRole('button', { name: /^Next/ }), 'Done'], { of: [popup()] })
  } },
  build: { today: '2026-12-16', before: async () => {
    await asks('TC', 'call', ['2027-02-09'])
    const { '2027-02-09': _, ...rest } = await fillMonth(db, '2027-02-01', { '2027-02-09': (await one("select id from people where initials = 'TC'")).id })
    return rest // every other day, for the picture of a full month
  }, walk: async ({ ready: full }) => {
    await signIn('PC'); await month('February 2027'); await shot(1, ['Build February'], { of: [page.locator('[aria-label="Previous month"]')] })
    await click(button('Build February')); await page.locator('.build-bar').waitFor(); if (phone) await click(button('Decide this request before you can save'))
    await shot(2, [page.locator('.todo').first()], { of: [page.locator('.build-bar')] })
    await click(page.getByRole('button', { name: /^Show .+ on the calendar$/ }).first()); await click(button('Approve')); await see('Approved.'); await done()
    await openDay('2027-02-26'); await shot(3, [popup().locator('.pick:enabled').first()], { of: [popup()] }); await click(button('Close'))
    await db.query("insert into month_drafts (person_id, month, days) select id, '2027-02-01', $1 from people where initials = 'DD' on conflict (person_id, month) do update set days = excluded.days", [JSON.stringify(full)])
    await page.reload(); await page.locator('.topbar').waitFor(); await month('February 2027'); await click(button('Continue building February'))
    await shot(4, [page.locator('.build-bar .progress')], { of: [page.locator('.build-bar')] }) // the picture is of the bar and the days under it
    await click(page.locator('.build-bar .btn.primary', { hasText: /^Save/ })); await shot(5, ['Save and show everyone'], { of: [page.locator('.build-bar')] })
  } },
  'change-month': { today: '2027-01-20', before: async () => doAs('PC', 'save_month', { p_month: '2027-02-01', p_days: await fillMonth(db, '2027-02-01') }), walk: async () => {
    await signIn('PC'); await month('February 2027'); await shot(1, ['Change February'], { of: [page.locator('[aria-label="Previous month"]')] })
    await click(button('Change February')); await page.locator('.build-bar').waitFor(); await openDay('2027-02-06')
    await shot(2, [popup().locator('.radios').first()], { of: [popup()] })
    await click(popup().locator('.radios label', { hasText: /^ ?Just / })); const who = popup().locator('.pick:enabled:not([aria-pressed="true"])').nth(1)
    await shot(3, [who], { of: [popup()] }); await click(who); await popup().waitFor({ state: 'detached' })
    await click(page.locator('.build-bar .btn.primary', { hasText: /^Save/ })); await shot(4, ['Save and show everyone'], { of: [page.locator('.build-bar')] })
  } },
  'take-back': { before: async () => decides(await asks('JG', 'vacation', VACATION)), walk: async () => {
    await signIn('PC'); await month('June 2027'); await shot(1, [VACATION.map(cell)], { month: true })
    await openDay('2027-06-11'); await click(page.getByText('Take back vacation days', { exact: true })); await see('which the vacation blocks now')
    await shot(2, [popup().locator('.day-choices-list')], { of: [popup()] })
    await shot(3, [[page.getByText('which the vacation blocks now').first(), page.getByText('Nobody is put on call by this').first()]], { of: [popup()] })
    await shot(4, ['Take back Fri Jun 11'], { of: [popup()] })
  } },
  account: { before: () => db.query("insert into auth.users (email, raw_user_meta_data) values ('new.person@example.com', '{\"initials\": \"NP\", \"full_name\": \"New Person\"}')"), walk: async () => {
    await signIn('PC'); await open('Approvals'); const card = page.locator('.card', { hasText: 'New account' }).last()
    await shot(1, ['New account · New Person'], { of: [card] })
    await shot(2, [page.getByText('as a new call taker').first()], { of: [card] })
    await shot(3, ['Approve', 'Deny'], { of: [card] })
  } },
}

const asked = process.argv.slice(2)
const wrong = asked.filter((id) => !WALKS[id])
if (wrong.length) { console.error(`There's no task called ${wrong.join(', ')}. The tasks: ${Object.keys(WALKS).join(', ')}`); process.exit(2) }
let browser
for (const channel of ['chrome', 'msedge']) { try { browser ??= await chromium.launch({ channel }) } catch { /* try the next one */ } }
if (!browser) { console.error('This needs Chrome or Edge installed.'); process.exit(1) }
const tools = await browser.newPage()
mkdirSync(root('public/how-to'), { recursive: true })
const failed = []
for (task of TASKS.filter((t) => !asked.length || asked.includes(t.id))) {
  for (const screen of SCREENS) {
    phone = screen === 'phone'; taken = []
    const { today = '2027-03-10', before, walk } = WALKS[task.id]
    const noon = new Date(`${today}T12:00:00`)
    db = await openDatabase()
    await db.query("select set_config('test.today', $1, false)", [today])
    const ready = await before?.().catch((e) => { throw new Error(`${task.id}, setting up: ${e.message}`) })
    if (!['change', 'answer', 'follow'].includes(task.id)) await noNews() // those are about the news
    clock = new Date(noon.getTime() - 28 * 3600_000); await pretendTimes()
    for (const [real, other] of Object.entries(MADE_UP)) {
      await db.query('update people set initials = $2, email = $3 where initials = $1', [real, other, `${other.toLowerCase()}@example.com`])
      await db.query('update auth.users set email = $2 where email = $1', [`${real.toLowerCase()}@test`, `${other.toLowerCase()}@example.com`])
    }
    const supabase = await startSupabase(db, () => noon.getTime())
    process.env.VITE_SUPABASE_URL = supabase.url // comes before anything in .env, so this can't reach the real schedule
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'pictures'
    const site = await createServer({ logLevel: 'error', server: { port: 0, host: '127.0.0.1', hmr: false, watch: null } }); await site.listen()
    const address = `http://127.0.0.1:${site.httpServer.address().port}`
    const context = await browser.newContext({ ...(phone ? devices['iPhone 13'] : { viewport: { width: 1280, height: 900 } }), deviceScaleFactor: phone ? 2 : 1.5, reducedMotion: 'reduce' })
    page = await context.newPage(); page.setDefaultTimeout(8000)
    await page.clock.setFixedTime(noon)
    page.on('pageerror', (e) => console.error(`${task.id}, ${screen}: ${e.message}`))
    try {
      await page.goto(address); await walk({ address, ready })
      const missing = task.steps.map((_, i) => i + 1).filter((n) => !taken.includes(n))
      if (missing.length) throw new Error(`no picture of step ${missing.join(', ')}`)
      console.log(`${task.id}, ${screen}: ${taken.length} pictures`)
    } catch (e) { failed.push(task.id); console.error(`${task.id}, ${screen}: ${e.message}`); if (process.env.SHOW_FAILED) await page.screenshot({ path: `${process.env.SHOW_FAILED}/failed-${task.id}-${screen}.png` }) }
    await context.close(); await site.close(); await supabase.close(); await db.close()
  }
  if (failed.includes(task.id)) continue
  const all = JSON.parse(readFileSync(TAKEN, 'utf8')) // read again each time, so two runs at once don't undo each other
  writeFileSync(TAKEN, `${JSON.stringify(Object.fromEntries(TASKS.map((t) => [t.id, t.id === task.id ? t.steps.map((s) => saidIn(s).flatMap(namesIn)) : all[t.id]]).filter(([, v]) => v)), null, 1)}\n`)
}
await browser.close()
if (failed.length) console.error(`\nNot finished: ${[...new Set(failed)].join(', ')}. Their old names are kept, so the check still knows.`)
process.exit(failed.length ? 1 : 0)
