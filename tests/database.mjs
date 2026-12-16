// A private copy of the database, in memory: the real migrations plus made-up accounts. It never touches Supabase.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'

const here = (p) => new URL(p, import.meta.url)
const iso = (v) => v.replace(' ', 'T').replace(/\+00$/, '+00:00')

export const START = '2026-12-16' // "today" in the tests, unless a test changes it
export const PASSWORD = 'made-up-password'

export async function makeDatabase() {
  const db = await PGlite.create({
    parsers: {
      20: Number, 1700: Number, 1082: (v) => v, 1184: iso,
      1182: (v) => v.replace(/[{}]/g, '').split(',').filter(Boolean),
    },
  })
  await db.exec(readFileSync(here('supabase-stand-in.sql'), 'utf8'))
  const folder = here('../supabase/migrations/')
  for (const file of readdirSync(folder).filter((f) => f.endsWith('.sql')).sort()) {
    // Extensions live in Supabase; the stand-in covers what we use from them.
    const sql = readFileSync(new URL(file, folder), 'utf8').replace(/^create extension .*;$/gim, '')
    try { await db.exec(sql) } catch (e) { throw new Error(`${file}: ${e.message}`) }
  }
  await db.exec(`
    create schema test;
    create table test.clock (today date);
    insert into test.clock values ('${START}');
    create or replace function public.today_local() returns date
      language sql stable security definer set search_path = '' as 'select today from test.clock';
    insert into auth.users (email, password, raw_user_meta_data)
      select lower(i) || '@test.local', '${PASSWORD}', jsonb_build_object('initials', i, 'full_name', 'Test ' || i)
      from unnest(array['JG', 'MW', 'PC', 'PD', 'SC', 'TC']) i;
    update public.people p set auth_user_id = u.id, email = u.email
      from auth.users u where u.email = lower(p.initials) || '@test.local';
    update public.account_requests set status = 'approved';
    insert into public.user_roles select id, 'admin' from public.people where initials = 'MW';
  `)
  return db
}
