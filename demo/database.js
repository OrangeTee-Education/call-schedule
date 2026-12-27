// The demo's own copy of the schedule (#96): the database the checks use (PGlite) also runs in a browser. It's built from
// supabase/migrations each time the page opens, so the demo has the same rules as the real app, and it's gone when the
// page closes. The app's requests to the made-up Supabase address are answered here, inside the page.
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import startCalendar from 'virtual:calendar-function' // supabase/functions/calendar, put here by vite.demo.config.js
import stubs from '../tests/support/supabase-stubs.sql?raw'
import { buildDatabase } from '../tests/support/build-database.js'
import { answerRequests, runCalendar } from '../tests/support/answer-requests.js'
import { DEMO_TODAY, setUpDemo } from '../scripts/practice-demo.js'

const MIGRATIONS = import.meta.glob('../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true })

export async function openCopy() {
  const db = await PGlite.create({ extensions: { pgcrypto } })
  await buildDatabase(db, { stubs, migrations: Object.entries(MIGRATIONS), without2026: true })
  await db.query("select set_config('test.today', $1, false)", [DEMO_TODAY])
  await setUpDemo(db, async (job) => { // each on its own, like in the real app
    await db.exec('begin'); const result = await job(); await db.exec('commit')
    return result
  })

  const answer = answerRequests(db, Date.now, runCalendar(startCalendar, db), { remindOfUnfinished: true })
  const { origin } = new URL(import.meta.env.VITE_SUPABASE_URL)
  const { fetch } = window
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, window.location.href)
    return url.origin === origin ? answer(new Request(input, init)) : fetch.call(window, input, init)
  }
}

