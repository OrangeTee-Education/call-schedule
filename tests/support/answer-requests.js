// Answers the app's requests in Supabase's place: sign-in, reading tables and calling functions, all against the throwaway
// database and as the person who is signed in. Works in Node and in a browser, so there's one copy: supabase-server.js puts
// it behind an address for the checks and the practice copy, and the demo page answers itself with it (#96).
import { callAs } from './build-database.js'

const b64 = (o) => btoa(JSON.stringify(o)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const unb64 = (text) => JSON.parse(atob(text.replaceAll('-', '+').replaceAll('_', '/')) || '{}')

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }
export const json = (status, value) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json', ...CORS } })

// The real calendar function (supabase/functions/calendar/index.ts), answered by the throwaway database instead of Supabase
// (#10). The function is written for Supabase's own runtime (Deno), so this gives it the few things it expects from there.
// `start(Deno, fetch)` runs the function's code: calendar.js loads it in Node, and vite.demo.config.js for the demo.
// `answer` ({ p_secret }) is what the database says: calendar_days, called as the only role allowed to. A check can put a
// failure in its place. Returns the function: give it a Request, or a link, and get the Response.
const ENV = { SUPABASE_URL: 'http://supabase.test', SUPABASE_SECRET_KEYS: '{"default":"test"}' }
export function runCalendar(start, db, answer = async (args) => Response.json(await callAs(db, null, 'calendar_days', args, 'service_role'))) {
  let handler
  const Deno = { env: { get: (name) => ENV[name] }, serve: (fn) => { handler = fn } }
  const fetch = async (url, { headers, body }) => {
    if (url !== `${ENV.SUPABASE_URL}/rest/v1/rpc/calendar_days` || headers.apikey !== 'test') throw new Error(`calendar tried to reach ${url}`)
    return answer(JSON.parse(body))
  }
  start(Deno, fetch)
  return (request) => handler(typeof request === 'string' ? new Request(request) : request)
}

// Returns what answers: give it a Request, and get the Response. `now()` is the time it's pretending to be, in
// milliseconds, and `calendar` is what runCalendar returned. `remindOfUnfinished` is for the demo (#96): nobody is reminded of
// a month that's finished, and its next open month, February, already is. So the button there sends the first unfinished one's.
const UNFINISHED = "(select min(m)::date from generate_series(public.next_open_month(), public.next_open_month() + interval '1 year', interval '1 month') m where not public.month_is_saved(m::date))"
export function answerRequests(db, now, calendar, { remindOfUnfinished = false } = {}) {
  // One connection, so requests take turns.
  let turn = Promise.resolve()
  const inTurn = (job) => {
    const mine = turn.then(async () => {
      await db.exec('begin')
      try { const r = await job(); await db.exec('commit'); return r } catch (e) { await db.exec('rollback'); throw e }
    })
    turn = mine.catch(() => {})
    return mine
  }

  async function answer(authorization, url, body) {
    const userId = unb64(authorization?.split('.')[1] ?? '').sub ?? null
    const name = url.pathname.split('/').pop()
    if (url.pathname.startsWith('/auth/')) {
      if (name === 'signup') { // like Supabase: the account exists, but nobody is signed in yet
        const { rows: [u] } = await db.query('insert into auth.users (email, raw_user_meta_data) values ($1, $2::jsonb) returning id, email', [body.email, JSON.stringify(body.data)])
        return { ...u, aud: 'authenticated' }
      }
      if (name !== 'token') return {}
      const { rows: [u] } = await db.query('select id, email from auth.users where email = $1', [body.email])
      const exp = Math.floor(now() / 1000) + 86400
      return { access_token: `${b64({ alg: 'none' })}.${b64({ sub: u.id, exp })}.test`, token_type: 'bearer', expires_in: 86400, expires_at: exp, refresh_token: 'test', user: { ...u, aud: 'authenticated' } }
    }
    if (url.pathname.includes('/rpc/')) return callAs(db, userId, name, body)
    // The practice copy's outbox (#6): every email the app would have sent. Nothing is sent from here.
    if (url.pathname === '/practice/outbox') {
      const { rows } = await db.query("select id, body from net.sent order by id desc")
      return rows.map((r) => ({ id: r.id, ...r.body }))
    }
    // The practice copy's two reminder buttons (#7): the next open month's reminder or round-up, for everyone it goes to.
    // Forgets that it went out first, so the button works every time.
    if (url.pathname === '/practice/reminder') {
      const kind = body.which === '10th' ? 'reminder_10th' : 'roundup_15th'
      const month = remindOfUnfinished && kind === 'reminder_10th' ? UNFINISHED : 'public.next_open_month()'
      await db.query(`delete from public.reminders_sent where kind = $1 and month = ${month}`, [kind])
      const { rows } = await db.query(`select public.send_month_reminder($1, ${month}) as who`, [kind])
      return { emailed: rows[0].who }
    }
    // The practice copy's Phone calendar (#10): the file each person's phone would get, from the real function. Someone
    // who hasn't made a link gets one just for this look, and it's gone again right after.
    if (url.pathname === '/practice/calendar') {
      const { rows: people } = await db.query(`select p.initials, p.id, l.secret from public.people p left join public.calendar_links l on l.person_id = p.id order by p.initials`)
      const files = []
      await db.exec('savepoint look')
      for (const p of people) {
        const secret = p.secret ?? (await db.query('insert into public.calendar_links (person_id) values ($1) returning secret', [p.id])).rows[0].secret
        const res = await calendar(`http://supabase.test/calendar/${secret}.ics`)
        files.push({ initials: p.initials, made: Boolean(p.secret), ok: res.ok, file: await res.text() })
      }
      await db.exec('rollback to savepoint look')
      return files
    }
    if (!/^\w+$/.test(name)) throw new Error(`Unexpected table ${name}`)
    const order = url.searchParams.get('order')?.match(/^(\w+)(\.desc)?/)
    const where = url.searchParams.get('status') === 'eq.pending' ? "where status = 'pending'" : ''
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ''])
    await db.exec(`set local role ${userId ? 'authenticated' : 'anon'}`)
    // Like Supabase, only the columns asked for, so a column that isn't readable (people.email, #6) is refused.
    const asked = url.searchParams.get('select') ?? '*'
    const columns = asked === '*' ? '*' : asked.split(',').map((c) => c.trim()).filter((c) => /^\w+$/.test(c)).join(', ')
    const { rows } = await db.query(`select coalesce(json_agg(t), '[]')::text as value from (select ${columns} from public.${name} ${where} ${order ? `order by ${order[1]} ${order[2] ? 'desc' : ''}` : ''}) t`)
    return JSON.parse(rows[0].value)
  }

  return async (request) => {
    const url = new URL(request.url)
    // Someone's calendar link, answered by the real function (#10).
    if (url.pathname.startsWith('/functions/v1/calendar/')) {
      return inTurn(() => calendar(new Request(new URL(url.pathname.replace('/functions/v1', ''), 'http://supabase.test'), { method: request.method })))
    }
    try {
      const text = await request.text()
      return json(200, await inTurn(() => answer(request.headers.get('authorization'), url, text ? JSON.parse(text) : {})))
    } catch (e) { return json(400, { message: e.message }) }
  }
}
