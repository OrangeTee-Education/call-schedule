// Builds a throwaway database from supabase/migrations, so the checks always test the rules as they are in the repo.
// It runs inside Node (PGlite), with nothing to install. With TEST_DATABASE_URL set, as on GitHub, it uses that
// Postgres server instead. It never connects to the real Supabase project.
import { readFileSync, readdirSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import pg from 'pg'

const here = (p) => new URL(p, import.meta.url)
const MIGRATIONS = here('../../supabase/migrations/')

// The checks pretend it's this day, so they mean the same thing whenever they run.
export const TODAY = '2026-12-16'

// `emailSafety: true` leaves the safety switch as the migrations set it (on: every email to MW). Otherwise it's off, so
// the checks and the practice copy see who each email is really for. Nothing is ever sent either way (net.sent).
export async function openDatabase({ emailSafety = false } = {}) {
  const url = process.env.TEST_DATABASE_URL
  let db
  if (url) {
    const name = `rules_${process.pid}_${Date.now()}`
    const admin = new pg.Client(url)
    await admin.connect()
    await admin.query(`create database ${name}`)
    const at = new URL(url)
    at.pathname = `/${name}`
    const connect = async () => { const c = new pg.Client(at.href); await c.connect(); return c }
    const client = await connect()
    db = {
      exec: (sql) => client.query(sql),
      query: (sql, args) => client.query(sql, args),
      connect,
      close: async () => { await client.end(); await admin.query(`drop database ${name} with (force)`); await admin.end() },
    }
  } else {
    const lite = await PGlite.create({ extensions: { pgcrypto } })
    db = { exec: (sql) => lite.exec(sql), query: (sql, args) => lite.query(sql, args), connect: null, close: () => lite.close() }
  }

  await db.exec(readFileSync(here('./supabase-stubs.sql'), 'utf8'))
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    // pg_net and pg_cron only exist on Supabase; the stubs stand in for them
    const sql = readFileSync(new URL(file, MIGRATIONS), 'utf8').replace(/^create extension if not exists pg_(net|cron).*$/gm, '')
    try { await db.exec(sql) } catch (e) { throw new Error(`${file}: ${e.message}`) }
  }
  // A sign-in for each of the six people, MW as admin, and a "today" the checks can move.
  await db.exec(`
    insert into auth.users (email) select lower(initials) || '@test' from public.people;
    update public.people set email = lower(initials) || '@test';
    delete from public.account_requests;
    insert into public.user_roles select id, 'admin' from public.people where initials = 'MW';
    ${emailSafety ? '' : 'update public.email_safety set send_all_to = null;'}
    create or replace function public.today_local() returns date language sql stable security definer set search_path = '' as
      $$ select coalesce(nullif(current_setting('test.today', true), ''), '${TODAY}')::date $$;
  `)
  return db
}

// Call a database function the way the website does: as that signed-in person, with named arguments.
// Returns what it returns, or throws the message the person would see. `db` can be any open connection.
// `role` is for a call that doesn't come from the website: an Edge Function calls as service_role (#10).
export async function callAs(db, userId, fn, args = {}, role = userId ? 'authenticated' : 'anon') {
  const { rows: [f] } = await db.query(
    `select proargnames as names, (select array_agg(format_type(t, null) order by n) from unnest(proargtypes::oid[]) with ordinality x(t, n)) as types
       from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [fn])
  if (!f) throw new Error(`There is no database function called ${fn}.`)
  const given = Object.keys(args)
  for (const a of given) if (!f.names?.includes(a)) throw new Error(`${fn} has no argument called ${a}.`)
  const list = given.map((a) => `${a} => x.${a}`).join(', ')
  const from = given.length ? ` from json_to_record($1) as x(${given.map((a) => `${a} ${f.types[f.names.indexOf(a)]}`).join(', ')})` : ''
  await db.exec('savepoint call')
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ''])
    await db.exec(`set local role ${role}`)
    const { rows } = await db.query(`select to_json(public.${fn}(${list}))::text as value${from}`, given.length ? [JSON.stringify(args)] : [])
    await db.exec('reset role; release savepoint call')
    return JSON.parse(rows[0].value)
  } catch (e) {
    await db.exec('rollback to savepoint call; reset role')
    throw e
  }
}
