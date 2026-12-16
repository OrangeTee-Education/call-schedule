-- Issue #22: nobody is on call on a day they're off, whichever way the call gets onto the schedule.
-- "Off" = vacation, approved no call, or a weekend blocked by vacation (every row in unavailable_days).
--
-- 1. Entering the schedule saves nothing while anyone in it is off that day, or while a request that touches
--    those days is still waiting for a decision. The message lists everything to fix.
-- 2. A swap onto a day off is allowed, because the person taking it agrees. They have to say so, and the day
--    then comes off their time off. The rest of the time off, and the weekends a vacation blocks, stay.
-- 3. Vacation and no call can't be requested while you're on call on one of those days, or in a weekend the
--    vacation would block. Finding someone to take the call is up to you: swap first, then ask. Approval checks
--    again, in case you took a call in a swap while the request was waiting.
--
-- Each function locks the people involved first, so an approval and a schedule entry at the same moment
-- can't both pass their checks.

-- ---------- Helpers (used by the functions below; nobody using the website can call them) ----------

-- The weekend days blocked around every full Mon–Fri week in p_days.
create function public.blocked_weekend_days(p_days date[]) returns date[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct x order by x), '{}')
    from unnest(p_days) m, unnest(array[m - 3, m - 2, m - 1, m + 5, m + 6]) x
   where extract(isodow from m) = 1
     and array[m + 1, m + 2, m + 3, m + 4] <@ p_days
     and not (x = any (p_days))
$$;

-- "Mon Apr 12 – Fri Apr 16, Sun Apr 18"
create function public.days_text(p_days date[]) returns text
language sql immutable set search_path = '' as $$
  select string_agg(to_char(a, 'Dy Mon FMDD') || case when b > a then ' – ' || to_char(b, 'Dy Mon FMDD') else '' end, ', ' order by a)
    from (select min(x) a, max(x) b
            from (select x, x - (row_number() over (order by x))::int as run
                    from (select distinct unnest(p_days) x) d) r
           group by run) s
$$;

-- Which of these days is this person off, and why? One row per day.
create function public.days_off(p_person uuid, p_days date[]) returns table (day date, why text)
language sql stable security definer set search_path = '' as $$
  select distinct on (u.day) u.day,
         case u.reason when 'vacation' then 'on vacation' when 'no_call' then 'approved for no call'
                       else 'off for the weekend around a vacation' end
    from public.unavailable_days u
   where u.person_id = p_person and u.day = any (p_days)
   order by u.day, u.reason  -- the enum's order: vacation, no_call, blackout
$$;

-- "on vacation Wed Apr 14; approved for no call Sat Apr 24", or null if they aren't off at all.
create function public.days_off_text(p_person uuid, p_days date[]) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(why || ' ' || days, '; ' order by first_day)
    from (select why, public.days_text(array_agg(day)) as days, min(day) as first_day
            from public.days_off(p_person, p_days) group by why) s
$$;

revoke execute on function public.blocked_weekend_days(date[]), public.days_text(date[]),
  public.days_off(uuid, date[]), public.days_off_text(uuid, date[]) from public, anon, authenticated;

-- ---------- Making a request ----------
create or replace function public.submit_request(p_type public.request_type, p_start date, p_end date default null, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  v_days date[];
  v_role public.app_role;
  v_id uuid;
  v_today date := public.today_local();
  v_clash date;
  v_call date[];
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;
  if p_start is null then raise exception 'Choose a day.'; end if;
  if p_end is not null and p_end < p_start then raise exception 'The end date is before the start date.'; end if;

  if p_type = 'vacation' then
    if p_end is null then p_end := p_start; end if;
    select array_agg(g::date order by g) into v_days from generate_series(p_start, p_end, interval '1 day') g;
    v_role := case when public.person_has_role(me, 'vacation_scheduler') then 'call_scheduler' else 'vacation_scheduler' end;
  else
    if v_today > public.request_deadline(p_start) then
      raise exception 'Requests for % closed on %. Arrange a swap instead.',
        to_char(p_start, 'FMMonth YYYY'), to_char(public.request_deadline(p_start), 'Mon FMDD');
    end if;
    if p_end is null then
      v_days := public.package_days(p_start, p_type);
    else
      select array_agg(g::date order by g) into v_days from generate_series(p_start, p_end, interval '1 day') g;
    end if;
    -- drop package days in a month that is already closed (e.g. a Monday before in the previous month)
    select array_agg(x order by x) into v_days from unnest(v_days) x where v_today <= public.request_deadline(x);
    v_role := case when public.person_has_role(me, 'call_scheduler') then 'vacation_scheduler' else 'call_scheduler' end;
  end if;
  if v_days is null then raise exception 'Those days are no longer open for requests.'; end if;

  -- one request at a time per person, so two quick clicks can't both pass the check below
  perform 1 from public.people where id = me for update;
  if p_type = 'vacation' then
    if exists (select 1 from public.requests
               where person_id = me and type = 'vacation'
                 and status in ('pending', 'approved', 'withdrawal_pending') and v_days <@ days) then
      raise exception 'You already have a vacation request for these days.';
    end if;
  else
    select min(x) into v_clash
      from public.requests r, unnest(r.days) x
     where r.person_id = me and r.status in ('pending', 'approved', 'withdrawal_pending') and x = any (v_days);
    if v_clash is not null then
      raise exception 'You already have a request that includes %. Delete or withdraw that one first.', to_char(v_clash, 'Dy Mon FMDD');
    end if;
  end if;

  -- Time off on a day you're already on call: find someone to take the call first, then ask.
  if p_type <> 'call' then
    select array_agg(day) into v_call from public.assignments where person_id = me and day = any (v_days);
    if v_call is not null then
      raise exception 'You''re on call %. Swap that call with someone first, then ask for the time off.', public.days_text(v_call);
    end if;
  end if;
  if p_type = 'vacation' then
    select array_agg(day) into v_call from public.assignments where person_id = me and day = any (public.blocked_weekend_days(v_days));
    if v_call is not null then
      raise exception 'You''re on call %, in a weekend this vacation would block. Swap that call with someone first, then ask for the time off.',
        public.days_text(v_call);
    end if;
  end if;

  insert into public.requests (person_id, type, days, note, approver_role)
  values (me, p_type, v_days, nullif(trim(p_note), ''), v_role)
  returning id into v_id;
  return v_id;
end $$;

-- ---------- Deciding a request ----------
create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  me uuid := public.my_person_id();
  who text;
  held text;
  blocked date[] := '{}';
  clash date[];
  new_status public.request_status;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if not public.can_decide(r) then raise exception 'You can''t decide this request.'; end if;
  select initials into who from public.people where id = r.person_id for no key update;

  if r.status = 'pending' then
    if p_approve then
      if r.type = 'call' then
        select string_agg(to_char(a.day, 'Dy Mon FMDD') || ' is already held by ' || p.initials, '; ' order by a.day) into held
          from public.assignments a join public.people p on p.id = a.person_id
         where a.day = any (r.days) and a.person_id <> r.person_id;
        if held is not null then raise exception '%.', held; end if;
        if public.days_off_text(r.person_id, r.days) is not null then
          raise exception '% is %.', who, public.days_off_text(r.person_id, r.days);
        end if;
        insert into public.assignments (day, person_id, source, request_id)
        select x, r.person_id, 'committed', r.id from unnest(r.days) x order by x
        on conflict (day) do update set request_id = excluded.request_id, updated_at = now();
      else
        if r.type = 'vacation' then blocked := public.blocked_weekend_days(r.days); end if;
        select array_agg(day) into clash from public.assignments where person_id = r.person_id and day = any (r.days);
        if clash is not null then
          raise exception '% is on call %. They have to swap that call with someone before this can be approved.', who, public.days_text(clash);
        end if;
        select array_agg(day) into clash from public.assignments where person_id = r.person_id and day = any (blocked);
        if clash is not null then
          raise exception '% is on call %, in a weekend this vacation would block. They have to swap that call with someone before this can be approved.',
            who, public.days_text(clash);
        end if;
        insert into public.unavailable_days (person_id, day, reason, request_id)
        select r.person_id, x, case when r.type = 'vacation' then 'vacation' else 'no_call' end::public.unavailable_reason, r.id
          from unnest(r.days) x
        union all
        select r.person_id, x, 'blackout', r.id from unnest(blocked) x;
      end if;
      new_status := 'approved';
    else
      new_status := 'denied';
    end if;
  elsif r.status = 'withdrawal_pending' then
    if p_approve then
      -- release only the days the requester still holds (a day already swapped away stays with its new taker)
      delete from public.assignments where request_id = r.id and person_id = r.person_id;
      delete from public.unavailable_days where request_id = r.id;
      new_status := 'withdrawn';
    else
      new_status := 'approved';
    end if;
  else
    raise exception 'This request has already been decided.';
  end if;

  update public.requests
     set status = new_status, decided_by = me, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = r.id;
  return new_status;
end $$;

-- ---------- Swaps ----------
-- Offering one is unchanged: the app shows who is off, and the person taking the day decides.
-- Confirming: p_give_up lists the days off that the person taking the call agrees to lose. If they're off on a
-- day that isn't in it (say, a vacation approved since they opened the page), nothing changes and the message says so.
drop function public.respond_swap(uuid, boolean);
create function public.respond_swap(p_id uuid, p_accept boolean, p_give_up date[] default '{}') returns public.swap_status
language plpgsql security definer set search_path = '' as $$
declare
  s public.swaps;
  unseen date[];
begin
  select * into s from public.swaps where id = p_id for update;
  if not found or s.to_person is distinct from public.my_person_id() then raise exception 'Swap not found.'; end if;
  if s.status <> 'proposed' then raise exception 'This swap is no longer open.'; end if;
  if not p_accept then
    update public.swaps set status = 'declined', responded_at = now() where id = p_id;
    return 'declined';
  end if;
  perform 1 from public.people where id in (s.from_person, s.to_person) order by id for no key update;
  if (select count(*) from public.assignments where day = any (s.give_days) and person_id = s.from_person) <> cardinality(s.give_days)
     or (select count(*) from public.assignments where day = any (s.take_days) and person_id = s.to_person) <> cardinality(s.take_days) then
    raise exception 'The schedule changed since this swap was proposed.';
  end if;
  select array_agg(day) into unseen from public.days_off(s.to_person, s.give_days) where not (day = any (coalesce(p_give_up, '{}')));
  if unseen is not null then
    raise exception 'You''re %. Taking this call ends your time off on that day. Refresh the page, then confirm again if that''s what you want.',
      public.days_off_text(s.to_person, unseen);
  end if;
  -- Time off comes off first, then the call goes on. Asking for someone's day back counts as agreeing to it.
  delete from public.unavailable_days
   where (person_id = s.to_person and day = any (s.give_days))
      or (person_id = s.from_person and day = any (s.take_days));
  update public.assignments set person_id = s.to_person, swap_id = s.id, updated_at = now() where day = any (s.give_days);
  update public.assignments set person_id = s.from_person, swap_id = s.id, updated_at = now() where day = any (s.take_days);
  update public.swaps set status = 'confirmed', responded_at = now() where id = p_id;
  return 'confirmed';
end $$;
revoke execute on function public.respond_swap(uuid, boolean, date[]) from public, anon;
grant execute on function public.respond_swap(uuid, boolean, date[]) to authenticated;

-- ---------- Entering the confirmed schedule (admin or call scheduler) ----------
-- p_rows: [{"day": "2027-01-01", "initials": "JG"}, ...]
create or replace function public.import_confirmed(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  row jsonb; d date; p uuid; prev record; n int := 0; mismatches jsonb := '[]'::jsonb;
  waiting text;
  off text;
begin
  if not (public.has_role('admin') or public.has_role('call_scheduler')) then
    raise exception 'Only the call scheduler or an admin can enter the confirmed schedule.';
  end if;
  for row in select * from jsonb_array_elements(p_rows) loop
    if not exists (select 1 from public.people where initials = upper(row->>'initials')) then
      raise exception 'Unknown initials "%" on %.', row->>'initials', (row->>'day')::date;
    end if;
  end loop;

  perform 1 from public.people order by id for no key update;

  -- Housekeeping: every waiting request that touches these days. A vacation also touches the weekends it would block.
  select string_agg(format('• %s: %s %s (%s decides)', pp.initials,
                           case when r.status = 'withdrawal_pending' then 'withdraw ' else '' end
                             || case r.type when 'no_call' then 'no call' else r.type::text end,
                           public.days_text(r.days),
                           (select string_agg(dp.initials, ' or ' order by dp.initials)
                              from public.user_roles ur join public.people dp on dp.id = ur.person_id
                             where ur.role = r.approver_role)),
                    E'\n' order by r.days[1], pp.initials) into waiting
    from public.requests r join public.people pp on pp.id = r.person_id
   where r.status in ('pending', 'withdrawal_pending')
     and exists (
       select 1 from jsonb_array_elements(p_rows) x
        where (x->>'day')::date = any (r.days || case when r.type = 'vacation' then public.blocked_weekend_days(r.days) else '{}' end));

  select string_agg(format('• %s is %s', initials, public.days_off_text(id, days)), E'\n' order by initials) into off
    from (select pp.id, pp.initials, array_agg((x->>'day')::date) as days
            from jsonb_array_elements(p_rows) x join public.people pp on pp.initials = upper(x->>'initials')
           group by pp.id, pp.initials) s
   where public.days_off_text(id, days) is not null;

  if waiting is not null or off is not null then
    raise exception '%', concat_ws(E'\n', 'Nothing was saved.',
      'These requests need a decision first:' || E'\n' || waiting,
      'These people are on call on a day they''re off:' || E'\n' || off);
  end if;

  for row in select * from jsonb_array_elements(p_rows) loop
    d := (row->>'day')::date;
    select id into p from public.people where initials = upper(row->>'initials');
    select a.person_id, a.source, pp.initials into prev
      from public.assignments a join public.people pp on pp.id = a.person_id where a.day = d;
    if found and prev.source = 'committed' and prev.person_id <> p then
      mismatches := mismatches || jsonb_build_object('day', d, 'committed', prev.initials, 'confirmed', upper(row->>'initials'));
    end if;
    insert into public.assignments (day, person_id, source)
    values (d, p, 'confirmed')
    on conflict (day) do update set person_id = excluded.person_id, source = 'confirmed', updated_at = now();
    n := n + 1;
  end loop;
  return jsonb_build_object('imported', n, 'mismatches', mismatches);
end $$;
