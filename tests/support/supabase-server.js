// Stands in for Supabase while the Chrome checks run: sign-in, reading tables and calling functions,
// all against the throwaway database and as the person who is signed in.
import { createServer } from 'node:http'
import { callAs } from './database.js'

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')

export async function startSupabase(db, now) { // now() is the time the checks pretend it is, in milliseconds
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

  async function answer(req, url, body) {
    const userId = JSON.parse(Buffer.from(req.headers.authorization?.split('.')[1] ?? '', 'base64url').toString() || '{}').sub ?? null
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
      await db.query('delete from public.reminders_sent where kind = $1 and month = public.next_open_month()', [kind])
      const { rows } = await db.query('select public.send_month_reminder($1, public.next_open_month()) as who', [kind])
      return { emailed: rows[0].who }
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

  const server = createServer(async (req, res) => {
    const send = (status, value) => {
      res.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' })
      res.end(JSON.stringify(value))
    }
    if (req.method === 'OPTIONS') return send(200, {})
    let text = ''
    try { for await (const chunk of req) text += chunk } catch (e) {
      if (e.code === 'ECONNRESET') return // the page closed while it was still sending, as a check ended
      throw e
    }
    try {
      send(200, await inTurn(() => answer(req, new URL(req.url, 'http://test'), text ? JSON.parse(text) : {})))
    } catch (e) { send(400, { message: e.message }) }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)) } }
}
