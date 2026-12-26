// Opens the app on a practice copy of the schedule: npm run practice
// Nothing in it is real. It builds a throwaway database from supabase/migrations (the same one the checks use), with
// the 2026 schedule, the 2027 starting one and a finished January 2027 (practice-january.js), and the purple bar at the top signs you in as any of the six. Stopping it forgets everything.
import { createServer } from 'vite'
import { openDatabase } from '../tests/support/database.js'
import { startSupabase } from '../tests/support/supabase-server.js'
import { saveJanuary } from './practice-january.js'

delete process.env.TEST_DATABASE_URL // always the built-in database
const db = await openDatabase()
const now = new Date()
const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
await db.query("select set_config('test.today', $1, false)", [today]) // the checks pretend it's another day
await db.exec('begin'); await saveJanuary(db); await db.exec('commit')
const supabase = await startSupabase(db, Date.now)

// These come before anything in .env, so this can't reach the real schedule.
process.env.VITE_SUPABASE_URL = supabase.url
process.env.VITE_SUPABASE_PUBLISHABLE_KEY = 'practice'
process.env.VITE_PRACTICE = '1'
const site = await createServer({ server: { port: 5180 } }) // not npm run dev's address, so the two can't be mixed up
await site.listen()
console.log('\n  Practice copy of the call schedule. Nothing here is real.')
site.printUrls()
console.log('  Press Ctrl+C to stop. The next start is a fresh copy.\n')
