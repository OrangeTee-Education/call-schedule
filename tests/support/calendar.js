// The real calendar function (supabase/functions/calendar/index.ts), answered by the throwaway database instead of
// Supabase (#10). The function is written for Supabase's own runtime (Deno), so this gives it the few things it expects
// from there. The practice copy and the checks both use it.
import { readFileSync } from 'node:fs'
import { transformWithEsbuild } from 'vite'
import { callAs } from './database.js'

const FILE = new URL('../../supabase/functions/calendar/index.ts', import.meta.url)
const ENV = { SUPABASE_URL: 'http://supabase.test', SUPABASE_SECRET_KEYS: '{"default":"test"}' }

// `answer` ({ p_secret }) is what the database says: calendar_days, called as the only role allowed to. A check can put
// a failure in its place. Returns the function: give it a Request, or a link, and get the Response.
export async function openCalendar(db, answer = async (args) => Response.json(await callAs(db, null, 'calendar_days', args, 'service_role'))) {
  let handler
  const Deno = { env: { get: (name) => ENV[name] }, serve: (fn) => { handler = fn } }
  const fetch = async (url, { headers, body }) => {
    if (url !== `${ENV.SUPABASE_URL}/rest/v1/rpc/calendar_days` || headers.apikey !== 'test') throw new Error(`calendar tried to reach ${url}`)
    return answer(JSON.parse(body))
  }
  const { code } = await transformWithEsbuild(readFileSync(FILE, 'utf8'), 'index.ts', { sourcemap: false })
  new Function('Deno', 'fetch', `'use strict'; ${code}`)(Deno, fetch)
  return (request) => handler(typeof request === 'string' ? new Request(request) : request)
}
