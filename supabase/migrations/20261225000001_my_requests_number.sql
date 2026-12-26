-- #84 A number on My requests, and an entry there for anything someone else does that touches you (both plans agreed with
-- Matt, Dec 25, 2026).
--
-- 1. my_entries() works out your entries from the log. The functions that approve, swap and save don't change.
-- 2. entries_seen keeps which ones you were shown, and which you acknowledged, so it's the same on every device.
-- 3. my_page() is what the site asks for: your entries, and every step on each of your requests and swaps, with when you
--    acknowledged it. In a swap, both people see who acknowledged it (Matt, Dec 26, 2026).
-- 4. entries_start is where entries begin: the last line of the log when this file is applied, so everyone starts at zero.
--
-- It only adds things, and the website as it was uses none of them, so it can go live any time before the site is
-- published. The new site asks for the entries each time it loads, so this has to come first.

-- ---------- What you've seen ----------
-- Closed, like calendar_links: no website role can read it, and everything goes through the functions below. A row per
-- person and entry. `entry` is the entry's id: the first line in the log of what was done. `line` is the request or swap it
-- was on when it was acknowledged, as my_entries gives it.
-- NEVER give it the audit trigger: every visit to My requests would add a line to the log.
create table public.entries_seen (
  person_id uuid not null references public.people (id) on delete cascade,
  entry bigint not null,
  shown_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  line text,
  primary key (person_id, entry)
);

-- ---------- Where entries start ----------
-- One row. At launch it's set again, so nobody hears about the clean-up (README, "The number on My requests"):
--   update public.entries_start set after_id = (select coalesce(max(id), 0) from public.audit_log);
create table public.entries_start (
  only_row boolean primary key default true check (only_row),
  after_id bigint not null
);
insert into public.entries_start (after_id) select coalesce(max(id), 0) from public.audit_log;

alter table public.entries_seen enable row level security;
alter table public.entries_start enable row level security;
revoke all on public.entries_seen, public.entries_start from anon, authenticated, service_role;

-- ---------- Your entries ----------
-- [{ id, click, line, at, by, seen, log }], newest first: what other people did that touches you, until you acknowledge it
-- or its last day has passed.
--
-- One click is one entry, however many days or requests it covered. Everything done in one click has the same `at` and the
-- same actor in the log (#8), and `click` is the first line it wrote there. My requests puts each entry on the request or
-- swap it's about, so a click that touched two of yours comes as two pieces, each acknowledged with its own line:
--   id    the first line in the log of that piece, so it stays the same each time this is worked out
--   line  'r:<request>' or 's:<swap>', or null when it has a line to itself: a sign-up day a saved month gave away, a fix,
--         or a scheduler's decision that was changed. A piece lasts as long as the days of its line.
--   log   the lines of the log that touch you, the way history() gives them, so src/history.js words them for both. No notes.
--
-- `p_past` gives the settled ones instead, acknowledged or past, for the History list on My requests. Only those with a
-- line to themselves, with when you acknowledged them: a request's or a swap's steps come from my_page().
--
-- Who gets one:
--   A request: the person who asked. Also the scheduler whose decision was changed, in the same cases as the emails.
--   A swap: the one who didn't click. A new offer isn't here: it waits for an answer, and the menu counts it by itself.
--   A day that went from one person to another in a saved month: both, and whoever approved the request it came from.
--   A fix in the SQL editor: everyone whose call, time off, request or swap it changed.
-- Not here: what you do yourself, open days a saved month fills in, a schedule loaded all at once, and weekends blocked by
-- vacation, which are worked out again by themselves.
create function public.my_entries(p_past boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  me_text text := me::text;
  no_notes constant text[] := array['note', 'decision_note', 'taken_back_note'];
  v jsonb;
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;

  with
    mine as (  -- your requests and swaps as they are now, and their last day
      select 'r:' || id as line, (select max(x) from unnest(days) x) as last from public.requests where person_id = me
      union all
      select 's:' || id, (select max(x) from unnest(give_days || take_days) x) from public.swaps where me in (from_person, to_person)),
    log as (
      select l.id, l.at, l.table_name, l.action, l.row_key, l.old_row as o, l.new_row as n, coalesce(l.new_row, l.old_row) as r,
             (select p.id from public.people p where p.auth_user_id = l.actor) as by,
             min(l.id) over click as entry,
             bool_or(l.table_name = 'month_saves') over click as saved,
             bool_or(l.table_name = 'swaps') over click as swapped
        from public.audit_log l
       where l.id > (select after_id from public.entries_start)
         and l.table_name in ('requests', 'swaps', 'assignments', 'unavailable_days', 'month_saves')
      window click as (partition by l.at, l.actor)),
    theirs as (select * from log where by is distinct from me),

    -- Requests. A change of days alone is one request becoming two (split_request), unless a fix did it.
    asked as (
      select l.*, case when o ->> 'status' = n ->> 'status' then (o -> 'days') || (n -> 'days') else r -> 'days' end as days
        from theirs l
       where table_name = 'requests' and case
         when r ->> 'person_id' = me_text then
           action = 'DELETE' or o ->> 'status' <> n ->> 'status'
           or by is null and o -> 'days' is distinct from n -> 'days'
              and not exists (select 1 from theirs x where x.entry = l.entry and x.table_name = 'requests' and x.id <> l.id
                               and x.action <> l.action and x.r ->> 'person_id' = me_text)
         else by is not null and me_text = case  -- the scheduler whose decision it was
           when array[o ->> 'status', n ->> 'status'] in (array['approved', 'denied'], array['denied', 'approved']) then o ->> 'decided_by'
           when o ->> 'status' <> 'taken_back' and n ->> 'status' = 'taken_back' then n ->> 'decided_by'
           when o ->> 'status' = 'taken_back' and n ->> 'status' <> 'taken_back' then o ->> 'taken_back_by' end
         end),

    -- Days on call that changed hands, one row per day. In a swap, the swap itself says it.
    calls as (
      select l.id, l.entry, l.at, l.by, l.saved, c.action, c.day, c.was, c.now, coalesce(o, n) ->> 'request_id' as request, n ->> 'source' as source
        from theirs l, lateral (
          select l.action, r ->> 'day' as day, o ->> 'person_id' as was, n ->> 'person_id' as now
           where l.action <> 'UPDATE' or o -> 'day' = n -> 'day'
          union all select 'DELETE', o ->> 'day', o ->> 'person_id', null where l.action = 'UPDATE' and o -> 'day' <> n -> 'day'
          union all select 'INSERT', n ->> 'day', null, n ->> 'person_id' where l.action = 'UPDATE' and o -> 'day' <> n -> 'day') c
       where l.table_name = 'assignments' and not l.swapped and c.was is distinct from c.now),
    -- A year or a holiday sign-up loaded all at once, not a fix. Mirrors schedule() in src/history.js.
    loads as (
      select entry from calls where by is null group by entry
      having bool_and(action = 'INSERT' and request is null) and (bool_and(source = 'committed') or count(*) >= 365)),
    my_calls as (
      select min(id) as id, entry, at, by, saved, action, was, now, request, array_agg(day order by day) as days
        from calls c
       where case action
         when 'INSERT' then now = me_text and by is null and entry not in (select entry from loads)
         when 'DELETE' then was = me_text or (entry, request) in (select entry, row_key from asked) -- so it can say which days came off
         else me_text in (was, now)
           or saved and me_text = (select x.new_row ->> 'decided_by' from public.audit_log x  -- who had approved it by then
                                    where x.table_name = 'requests' and x.row_key = c.request and x.id < c.id order by x.id desc limit 1) end
       group by entry, at, by, saved, action, was, now, request),

    -- Vacation and no call that ended, or that a fix put there.
    off as (
      select min(l.id) as id, l.entry, l.at, l.by, d.action, d.x ->> 'request_id' as request, array_agg(d.x ->> 'day' order by d.x ->> 'day') as days
        from theirs l, lateral (select 'DELETE' as action, o as x union all select 'INSERT', n where l.by is null) d
       where l.table_name = 'unavailable_days' and d.x ->> 'person_id' = me_text and d.x ->> 'reason' <> 'blackout'
         and (o ->> 'person_id', o ->> 'day', o ->> 'reason') is distinct from (n ->> 'person_id', n ->> 'day', n ->> 'reason')
       group by l.entry, l.at, l.by, d.action, d.x ->> 'request_id'),

    lines as (
      select id, entry, 'r:' || row_key as about, at, by, 'requests' as table_name, action, array(select jsonb_array_elements_text(days)) as days,
             jsonb_build_object('key', row_key, 'part', row_key, 'old', o - no_notes, 'new', n - no_notes) as more
        from asked
      union all
      select id, entry, 's:' || row_key, at, by, table_name, action, array(select jsonb_array_elements_text((r -> 'give_days') || (r -> 'take_days'))),
             jsonb_build_object('key', row_key, 'old', o - no_notes, 'new', n - no_notes)
        from theirs
       where table_name = 'swaps' and me_text in (r ->> 'from_person', r ->> 'to_person') and (action = 'DELETE' or o ->> 'status' <> n ->> 'status')
      union all
      select id, entry, 'r:' || request, at, by, 'assignments', action, days, jsonb_build_object('was', was, 'now', now, 'request', request, 'days', days) from my_calls
      union all
      select id, entry, 'r:' || request, at, by, 'unavailable_days', action, days, jsonb_build_object('was', me, 'request', request, 'days', days) from off
),
    placed as (select l.*, m.line, m.last from lines l left join mine m on m.line = l.about),
    entries as (
      select min(id) as id, entry, line, at, by, coalesce(max(last), max((select max(x) from unnest(days) x))::date) as last,
             jsonb_agg(jsonb_build_object('id', id, 'at', at, 'by', by, 'table', table_name, 'action', action) || more order by id) as log
        from placed group by entry, line, at, by)
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'click', e.entry, 'line', e.line, 'at', e.at, 'by', e.by, 'seen', s.entry is not null, 'acknowledged', s.acknowledged_at,
                              'log', e.log || coalesce(m.log, '[]')) order by e.at desc, e.id desc), '[]')
    into v
    from entries e left join public.entries_seen s on s.person_id = me and s.entry = e.id
    left join lateral (  -- which month was saved, for its days
      select jsonb_build_array(jsonb_build_object('id', t.id, 'at', t.at, 'by', t.by, 'table', t.table_name, 'action', t.action,
               'month', r ->> 'month', 'changed', r -> 'changed', 'moved', r -> 'moved')) as log
        from theirs t where t.entry = e.entry and t.table_name = 'month_saves') m on true
   where case when p_past then e.line is null and (e.last < public.today_local() or s.acknowledged_at is not null)
              else e.last >= public.today_local() and s.acknowledged_at is null end;
  return v;
end $$;

-- ---------- Seen, and acknowledged ----------
-- The page sends the entries it really showed, not when it was opened or clicked: what it shows can be a minute old, and
-- something may have happened since. Anything that isn't an entry of yours is left out.
create function public.mark_entries_seen(p_ids bigint[]) returns void
language sql security definer set search_path = '' as $$
  insert into public.entries_seen (person_id, entry)
  select public.my_person_id(), (e ->> 'id')::bigint from jsonb_array_elements(public.my_entries()) e
   where (e ->> 'id')::bigint = any (p_ids)
  on conflict (person_id, entry) do nothing
$$;

-- One click on Acknowledge: every entry its line showed. It changes nothing else, and nobody is told. In a swap the other
-- person can see it on the swap's line, but it isn't news to them.
create function public.acknowledge_entries(p_ids bigint[]) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  insert into public.entries_seen (person_id, entry, acknowledged_at, line)
  select me, (e ->> 'id')::bigint, now(), e ->> 'line' from jsonb_array_elements(public.my_entries()) e where (e ->> 'id')::bigint = any (p_ids)
  on conflict (person_id, entry) do update set acknowledged_at = now(), line = excluded.line;
  -- Nothing left to acknowledge is fine when another device just did it.
  if not found and not exists (select 1 from public.entries_seen where person_id = me and entry = any (p_ids) and acknowledged_at is not null) then
    raise exception 'That isn''t open any more.';
  end if;
end $$;

-- ---------- What the page shows ----------
-- { entries, log, acknowledged }, all as they were at the same moment, so a line never has news on it without its step.
--   entries       my_entries(): the number, and what's new
--   log           the lines of history() about your requests and swaps, oldest first, all the way back. History decides who
--                 may see which note, so yours are in here. src/myRequests.js puts each one on its line
--   acknowledged  [{ line, at, by }]: each time you acknowledged one, and in a swap, each time the other person did. The
--                 Acknowledge button from before this (#75) kept its time on the swap, for whoever offered it
create function public.my_page() returns jsonb
language sql stable security definer set search_path = '' as $$
  with
    me as (select public.my_person_id()::text as id),
    log as (select (e ->> 'id')::bigint as id, e, e ->> 'at' as at, e ->> 'by' as by, e ->> 'table' as t from jsonb_array_elements(public.history()) e),
    mine as (
      select l.* from log l, me
       where case t
         when 'requests' then me.id = coalesce(e #>> '{new,person_id}', e #>> '{old,person_id}')
         when 'swaps' then me.id in (coalesce(e #>> '{new,from_person}', e #>> '{old,from_person}'), coalesce(e #>> '{new,to_person}', e #>> '{old,to_person}'))
         when 'assignments' then me.id in (e ->> 'was', e ->> 'now') and e ->> 'request' in (select r.id::text from public.requests r where r.person_id::text = me.id)
         when 'unavailable_days' then me.id = e ->> 'was' and e ->> 'request' is not null end)
  select jsonb_build_object(
    'entries', public.my_entries(),
    'log', (select coalesce(jsonb_agg(l.e order by l.id), '[]') from log l
             where l.id in (select id from mine)
                or l.t = 'month_saves' and exists (select 1 from mine m where m.at = l.at and m.by is not distinct from l.by)), -- which month was saved
    'acknowledged', (select coalesce(jsonb_agg(distinct jsonb_build_object('line', a.line, 'at', a.at, 'by', a.by)), '[]')
                       from (select line, acknowledged_at as at, person_id as by from public.entries_seen
                             union all select 's:' || id, acknowledged_at, from_person from public.swaps) a, me
                      where a.at is not null and a.line is not null
                        and (a.by::text = me.id or a.line in (select 's:' || w.id from public.swaps w where me.id in (w.from_person::text, w.to_person::text)))))
$$;

-- ---------- Access ----------
revoke execute on function public.my_page(), public.my_entries(boolean), public.mark_entries_seen(bigint[]), public.acknowledge_entries(bigint[])
  from public, anon, authenticated, service_role;
grant execute on function public.my_page(), public.my_entries(boolean), public.mark_entries_seen(bigint[]), public.acknowledge_entries(bigint[]) to authenticated;
