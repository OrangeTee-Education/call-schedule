// The real calendar function (supabase/functions/calendar/index.ts), loaded so it can run outside Supabase (#10). What it's
// given to run with is runCalendar in answer-requests.js. The practice copy, the checks and the demo all use it.
import { readFileSync } from 'node:fs'
import { transformWithEsbuild } from 'vite'
import { runCalendar } from './answer-requests.js'

const FILE = new URL('../../supabase/functions/calendar/index.ts', import.meta.url)

// The function's code without its types. It expects `Deno` and `fetch` to be there.
export const calendarCode = async () => (await transformWithEsbuild(readFileSync(FILE, 'utf8'), 'index.ts', { sourcemap: false })).code

// `answer` is runCalendar's: what the database says.
export async function openCalendar(db, answer) {
  return runCalendar(new Function('Deno', 'fetch', `'use strict'; ${await calendarCode()}`), db, answer)
}
