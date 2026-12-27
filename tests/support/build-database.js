// Builds the throwaway schedule in an empty database, and calls its functions the way the website does.
// Works in Node and in a browser, so there's one copy: the checks and the practice copy get to it through database.js, and
// the demo page through demo/database.js (#96). Nothing in here can connect to anything: it's given an open database.

// The checks pretend it's this day, so they mean the same thing whenever they run.
export const TODAY = '2026-12-16'

// `stubs` is supabase-stubs.sql, and `migrations` a list of [file name, sql].
// `emailSafety: true` leaves the safety switch as the migrations set it (on: every email to MW). Otherwise it's off, so
// the checks and the practice copy see who each email is really for. Nothing is ever sent either way (net.sent).
// `without2026` leaves out who was on call in 2026, which the demo doesn't use (#96). The holidays stay.
export async function buildDatabase(db, { stubs, migrations, emailSafety = false, without2026 = false }) {
  await db.exec(stubs)
  for (const [file, text] of [...migrations].sort(([a], [b]) => (a < b ? -1 : 1))) {
    // pg_net and pg_cron only exist on Supabase; the stubs stand in for them
    const sql = text.replace(/^create extension if not exists pg_(net|cron).*$/gm, '')
    try { await db.exec(sql) } catch (e) { throw new Error(`${file}: ${e.message}`) }
    if (without2026 && file.endsWith('_load_2026.sql')) await db.exec(DROP_2026)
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

// Taken out right after they're loaded, with what the log says about them. The setting is the one the README gives for
// fixing a day that has passed. It lasts only for this, so what's past is past in the finished copy.
const DROP_2026 = `
  begin;
  set local call_schedule.change_past = 'on';
  delete from public.assignments where day < '2027-01-01';
  delete from public.audit_log where table_name = 'assignments' and row_key < '2027';
  commit;`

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
