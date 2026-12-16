// Answers the app's calls the way Supabase would, from the private test database, with each person's real permissions.
// Sign-in here is a simple stand-in: real passwords, confirmation emails and reset links are not tested.
import http from 'node:http'

const encode = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const asUser = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, user_metadata: u.raw_user_meta_data, app_metadata: {}, created_at: '2026-12-01T00:00:00Z' })
const EXPIRES = 4_000_000_000 // far away, so a test can change the date without signing anyone out
const asSession = (u) => ({
  access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: u.id, exp: EXPIRES, role: 'authenticated' })}.x`,
  token_type: 'bearer', expires_in: 3600, expires_at: EXPIRES, refresh_token: `r${u.id}`, user: asUser(u),
})

export async function startApi(db, port) {
  const one = async (sql, args) => (await db.query(sql, args)).rows[0]

  async function auth(path, body, me) {
    if (path === 'token') {
      const u = body.refresh_token
        ? await one('select * from auth.users where id = $1', [body.refresh_token.slice(1)])
        : await one('select * from auth.users where email = $1 and password = $2', [body.email, body.password])
      return u ? [200, asSession(u)] : [400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }]
    }
    if (path === 'signup') {
      return [200, asUser(await one('insert into auth.users (email, password, raw_user_meta_data) values ($1, $2, $3) returning *', [body.email, body.password, body.data]))]
    }
    if (path === 'user') return [200, asUser(await one('select * from auth.users where id = $1', [me]))]
    return path === 'logout' ? [204] : [200, {}]
  }

  async function rest(url, body, me) {
    const args = []
    let sql
    const fn = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1]
    if (fn) {
      const f = await one(`select proargnames names, array(select format_type(t, null) from unnest(proargtypes) t) types
        from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [fn])
      const given = Object.entries(body).map(([name, value]) => {
        const type = f.types[f.names.indexOf(name)]
        args.push(type === 'jsonb' ? JSON.stringify(value) : value)
        return `${name} => $${args.length}::${type}`
      })
      sql = `select ${fn}(${given}) result`
    } else {
      const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/)[1]
      const where = []
      for (const [column, v] of url.searchParams) if (v.startsWith('eq.')) { args.push(v.slice(3)); where.push(`${column} = $${args.length}`) }
      const [column, direction] = url.searchParams.get('order')?.split('.') ?? []
      sql = `select * from ${table}${where.length ? ` where ${where.join(' and ')}` : ''}${column ? ` order by ${column} ${direction === 'desc' ? 'desc' : 'asc'}` : ''}`
    }
    try {
      return await db.transaction(async (tx) => {
        await tx.query(`select set_config('request.jwt.sub', $1, true)`, [me])
        await tx.query(`set local role ${me ? 'authenticated' : 'anon'}`)
        const { rows } = await tx.query(sql, args)
        return [200, fn ? rows[0].result : rows]
      })
    } catch (e) {
      return [400, { message: e.message, code: e.code }]
    }
  }

  const server = http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'content-type': 'application/json' })
      res.end(body === undefined ? '' : JSON.stringify(body))
    }
    if (req.method === 'OPTIONS') return send(204)
    try {
      let raw = ''
      for await (const part of req) raw += part
      const body = raw ? JSON.parse(raw) : {}
      const url = new URL(req.url, 'http://localhost')
      let me = ''
      try { me = JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url')).sub } catch { /* signed out */ }
      const path = url.pathname.match(/^\/auth\/v1\/(\w+)/)?.[1]
      send(...(path ? await auth(path, body, me) : await rest(url, body, me)))
    } catch (e) {
      console.error('Stand-in API:', req.url, e.message)
      send(500, { message: e.message })
    }
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', ok))
  return server
}
