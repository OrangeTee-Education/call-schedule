-- #8 The History page, and each day's trail (plan agreed with Matt, Dec 24, 2026).
--
-- 1. history(month) hands the app what the log says about that month, without what the reader may not see. The page turns
--    it into one card per request (src/history.js).
-- 2. The log itself is for the schedulers. Its rows are whole rows, with the notes in them, and a note can say why someone
--    needs time off. A note is for the person and the schedulers; a swap's note is for its two people and the schedulers.
-- 3. visible_notes() gives the app the notes the reader may see. 20261224000003_private_notes.sql then closes the columns.
-- 4. An account still waiting for approval could read month_saves (#32): who saved which month. It can't any more.
-- 5. Changes to settings and holidays are logged from now on. They weren't before.
--
-- Works with the website as it was before this change, so it can go live any time before the site is published.

-- ---------- An account waiting for approval reads nothing ----------
drop policy "signed-in users read" on public.month_saves;
create policy "call takers read" on public.month_saves for select to authenticated using (public.my_person_id() is not null);

-- ---------- Settings and holidays are logged ----------
-- As before, and it also knows a holiday by its date and settings by their year.
create or replace function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb := to_jsonb(coalesce(new, old));
begin
  insert into public.audit_log (table_name, row_key, action, old_row, new_row)
  values (tg_table_name, coalesce(r->>'id', r->>'day', r->>'person_id', r->>'observed_date', r->>'year'), tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
create trigger audit after insert or update or delete on public.settings for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.holidays for each row execute function public.audit_row();

-- ---------- The log itself is for the schedulers ----------
drop policy "call takers read" on public.audit_log;
create policy "schedulers read" on public.audit_log for select to authenticated using (public.is_scheduler());
create index audit_log_row_idx on public.audit_log (table_name, row_key);

-- ---------- What the log says about a month ----------
-- `p_month` is any day in the month, or null for everything. A month is the days asked for, not when it happened: JG's
-- call for Sat Apr 24, approved in January, is in April. Something without a day (settings, an account) goes by when it
-- happened.
--
-- Returns one entry per logged change, oldest first: { id, at, by, table, action, key, ... }. Everything done in one
-- action has the same `at` (the start of its transaction) and the same `by`: the person who did it, or null when it
-- wasn't done in the app.
--   requests: `key` is the request it began as, `part` this one. Giving back or taking back days of a vacation makes them a
--     request of their own (split_request, #40), which still belongs with the one it came from.
--   assignments: one entry for all the days that went from the same person to the same person in one action. `total` is how
--     many days the action filled in, other months included, and `middle` the one in the middle. A day that kept its person isn't in here.
--   unavailable_days: only time off that ended. Blocked weekends aren't in here: they're worked out from the vacation.
--   Never in here: an email address, someone's email settings, a draft (those aren't logged), or a click on Acknowledge.
create function public.history(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  sched boolean := public.is_scheduler();
  tz text := coalesce((select timezone from public.settings order by year desc limit 1), 'America/Chicago');
  v_all boolean := p_month is null;
  m date := date_trunc('month', p_month)::date;
  v_days text[];   -- the days looked at: the month's, then every day of the requests in it
  v_roots text[];
  v_parts jsonb;   -- { request: the request it began as }
  v jsonb;
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;

  -- Which request each one began as. A part is saved in the same action that takes its days off the other one.
  with recursive
    log as (select * from public.audit_log where table_name = 'requests'),
    parent as (
      select distinct on (i.row_key) i.row_key as part, u.row_key as came_from
        from log i join log u on u.action = 'UPDATE' and u.at = i.at and u.actor is not distinct from i.actor and u.row_key <> i.row_key
         and u.old_row -> 'person_id' = i.new_row -> 'person_id' and (u.old_row -> 'days') @> (i.new_row -> 'days')
         and not (u.new_row -> 'days' ?| array(select jsonb_array_elements_text(i.new_row -> 'days')))
       where i.action = 'INSERT' and i.new_row ->> 'status' <> 'pending'
       order by i.row_key, u.id),
    tree as (
      select k as part, k as root from (select distinct row_key as k from log) s where not exists (select 1 from parent where part = k)
      union all
      select p.part, t.root from parent p join tree t on t.part = p.came_from)
  select coalesce(jsonb_object_agg(part, root), '{}') into v_parts from tree;

  if not v_all then
    v_days := array(select g::date::text from generate_series(m, m + interval '1 month' - interval '1 day', interval '1 day') g);
    -- The requests with a day in the month, their other days, and whoever else asked for any of those.
    v_roots := array(select distinct v_parts ->> row_key from public.audit_log
                      where table_name = 'requests' and coalesce(new_row, old_row) -> 'days' ?| v_days);
    v_days := array(select unnest(v_days) union
                    select jsonb_array_elements_text(coalesce(new_row, old_row) -> 'days') from public.audit_log
                     where table_name = 'requests' and v_parts ->> row_key = any (v_roots));
    v_roots := array(select distinct v_parts ->> row_key from public.audit_log
                      where table_name = 'requests' and coalesce(new_row, old_row) -> 'days' ?| v_days);
  end if;

  with
    log as (
      select l.id, l.at, l.table_name, l.action, l.row_key, l.actor, l.old_row as o, l.new_row as n, coalesce(l.new_row, l.old_row) as r,
             (select p.id from public.people p where p.auth_user_id = l.actor) as by,
             v_all or date_trunc('month', l.at at time zone tz)::date = m as then_too
        from public.audit_log l),
    days as (
      select min(id) as id, at, action, actor, by, o ->> 'person_id' as was, n ->> 'person_id' as now, n ->> 'source' as source,
             coalesce(o, n) ->> 'request_id' as request, n ->> 'swap_id' as swap, array_agg(row_key order by row_key) as days
        from log
       where table_name = 'assignments' and (v_all or row_key = any (v_days)) and o -> 'person_id' is distinct from n -> 'person_id'
       group by 2, 3, 4, 5, 6, 7, 8, 9, 10),
    off as (
      select min(id) as id, at, action, by, o ->> 'person_id' as was, o ->> 'request_id' as request, array_agg(o ->> 'day' order by o ->> 'day') as days
        from log
       where table_name = 'unavailable_days' and action = 'DELETE' and o ->> 'reason' <> 'blackout' and (v_all or o ->> 'day' = any (v_days))
       group by 2, 3, 4, 5, 6),
    entries as (
      -- Requests
      select id, at, by, table_name, action, jsonb_build_object('key', v_parts ->> row_key, 'part', row_key,
               'old', o - hidden, 'new', n - hidden) as more
        from log, lateral (select case when sched or r ->> 'person_id' = me::text then '{}' else array['note', 'decision_note', 'taken_back_note'] end as hidden) h
       where table_name = 'requests' and (v_all or v_parts ->> row_key = any (v_roots))
      union all
      -- Swaps, except a click on Acknowledge
      select id, at, by, table_name, action, jsonb_build_object('key', row_key, 'old', o - hidden, 'new', n - hidden)
        from log, lateral (select case when sched or me::text in (r ->> 'from_person', r ->> 'to_person') then '{}' else array['note'] end as hidden) h
       where table_name = 'swaps' and (v_all or (r -> 'give_days') || (r -> 'take_days') ?| v_days)
         and (action <> 'UPDATE' or o - 'acknowledged_at' is distinct from n - 'acknowledged_at')
      union all
      -- Who's on call
      select d.id, d.at, d.by, 'assignments', d.action, jsonb_build_object('was', d.was, 'now', d.now, 'source', d.source, 'request', d.request,
               'swap', d.swap, 'days', d.days, 'total', a.total, 'middle', a.middle)
        from days d, lateral (select count(*) filter (where t.action = 'INSERT') as total, percentile_disc(0.5) within group (order by t.row_key) as middle
                                from log t where t.table_name = 'assignments' and t.at = d.at and t.actor is not distinct from d.actor) a
      union all
      -- Time off that ended
      select id, at, by, 'unavailable_days', action, jsonb_build_object('was', was, 'request', request, 'days', days) from off
      union all
      -- Saved months: this one, and any other that put someone on one of these days (Thu Feb 4 went with January)
      select id, at, by, table_name, action, jsonb_build_object('month', r ->> 'month', 'changed', r -> 'changed', 'moved', r -> 'moved')
        from log
       where table_name = 'month_saves' and (v_all or r ->> 'month' = m::text or at in (select at from days))
      union all
      select id, at, by, table_name, action, jsonb_build_object('key', row_key, 'old', o, 'new', n)
        from log
       where table_name = 'holidays' and (v_all or r ->> 'observed_date' = any (v_days)) or table_name = 'settings' and then_too
      union all
      -- A line written into the log by hand, for something the app didn't do itself (README, "The history")
      select id, at, by, 'history', action, jsonb_build_object('text', r ->> 'text') from log where table_name = 'history' and then_too
      union all
      -- Accounts and roles, for the schedulers. No email addresses, even for them: they have those elsewhere.
      select id, at, by, table_name, action, jsonb_build_object('key', row_key, 'initials', r ->> 'initials', 'full_name', r ->> 'full_name',
               'was', o ->> 'status', 'now', n ->> 'status', 'note', r ->> 'decision_note')
        from log where sched and table_name = 'account_requests' and then_too
      union all
      select id, at, by, table_name, action, jsonb_build_object('key', row_key, 'role', r ->> 'role')
        from log where sched and table_name = 'user_roles' and then_too and r ->> 'role' <> 'call_taker'
      union all
      select id, at, by, table_name, action, jsonb_build_object('key', row_key, 'initials', r ->> 'initials')
        from log where sched and table_name = 'people' and then_too
         and (action = 'DELETE' or action = 'UPDATE' and o ->> 'auth_user_id' is null and n ->> 'auth_user_id' is not null))
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'at', at, 'by', by, 'table', table_name, 'action', action) || more order by id), '[]')
    into v from entries;
  return v;
end $$;

-- ---------- The notes the reader may see ----------
-- { requests: { id: { note, decision_note, taken_back_note } }, swaps: { id: { note } } }, only the ones that have any.
create function public.visible_notes() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'requests', (select coalesce(jsonb_object_agg(id, jsonb_strip_nulls(jsonb_build_object('note', note, 'decision_note', decision_note, 'taken_back_note', taken_back_note))), '{}')
                   from public.requests
                  where coalesce(note, decision_note, taken_back_note) is not null
                    and (person_id = public.my_person_id() or public.is_scheduler())),
    'swaps', (select coalesce(jsonb_object_agg(id, jsonb_build_object('note', note)), '{}')
                from public.swaps
               where note is not null and (public.my_person_id() in (from_person, to_person) or public.is_scheduler())))
$$;

revoke execute on function public.history(date), public.visible_notes() from public, anon;
grant execute on function public.history(date), public.visible_notes() to authenticated;
