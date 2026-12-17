-- Issues #48, #27 and #41, and a Monday or Thursday bringing its weekend (agreed with Matt, Dec 17, 2026).
--
-- #48 Notes for the scheduler. One list of checks (notes_for), read by the approval card and by the approval itself,
--     so the two can't disagree. Each note names its rule. Most are notes the scheduler decides on; a few still block
--     (see "The model" in #1). Approving call for someone who's off is now a note: that day comes off their time off,
--     and the rest stays. Enter schedule still refuses it.
--     One request per person per day, whatever kind, whichever came first. Only the days a person still has count, so
--     someone who swapped a call away can then ask for that time off.
-- #27 Blocked weekends are worked out from all of a person's vacation days together, and again whenever their vacation
--     days or call days change, however that happens. A week that becomes partial opens its weekends. A day they're on
--     call is never blocked; if they swap it away again, it's blocked again.
-- #41 What's past is past. Requests, approvals and swaps refuse days that have passed, and a lock on the schedule
--     itself refuses changing a past day, whoever tries. Enter schedule can still fill an empty past day, or confirm
--     the person already on it, but never switch it to someone else.
--     To fix a real mistake, in the Supabase SQL editor:
--       begin; set local call_schedule.change_past = 'on'; <the fix>; commit;
-- Also: a call request on the Monday before a weekend, or the Thursday after it, asks for the whole package. If
--     someone else already has its Fri–Sun, it's for that day alone. No call on a Monday or Thursday is just that day.
--     Every day in a weekend package follows its Friday's deadline, so a day never has two deadlines.

-- ---------- Packages: a Monday or Thursday brings its weekend ----------

-- The Friday of the weekend package a day goes with, or null for a day that goes with none (a Tuesday, a Wednesday,
-- Veterans Day). block_friday covers Fri–Sun, a Monday holiday and Thanksgiving; this adds the Monday before and the
-- Thursday after. Mirrors packageFriday in src/dates.js.
create function public.package_friday(d date) returns date
language sql stable security definer set search_path = '' as $$
  select coalesce(public.block_friday(d),
    case when extract(isodow from d) = 1 then d + 4                                       -- the Monday before
         when extract(isodow from d) = 4 and public.holiday_rule_on(d) is null then d - 6  -- the Thursday after
    end)
$$;

-- Days a request on day d covers.
-- call: the full package (Mon before + Fri–Sun + Thu after, with the holiday variations), from any day in it;
-- no_call: the block itself (Fri–Sun, plus a Monday holiday or Thanksgiving Thursday), or just the day.
create or replace function public.package_days(d date, kind public.request_type) returns date[]
language plpgsql stable security definer set search_path = '' as $$
declare
  f date := case when kind = 'call' then public.package_friday(d) else public.block_friday(d) end;
  result date[];
begin
  if f is null then return array[d]; end if;
  result := array[f, f + 1, f + 2];
  if public.holiday_rule_on(f + 3) = 'monday' then result := result || (f + 3); end if;
  if public.holiday_rule_on(f - 1) = 'thanksgiving' then result := result || (f - 1); end if;
  if kind = 'call' then
    -- the Monday before, unless it's a holiday that belongs to the weekend before this one
    if public.holiday_rule_on(f - 4) is distinct from 'monday' then result := result || (f - 4); end if;
    -- the Thursday after, unless it's a holiday of its own (Veterans Day)
    if public.holiday_rule_on(f + 6) is null then result := result || (f + 6); end if;
  end if;
  return (select array_agg(x order by x) from (select distinct unnest(result) x) s);
end $$;

-- Last day to ask for these days: their Friday's deadline if they go with a weekend, else the first day's own.
create or replace function public.days_deadline(p_days date[]) returns date
language sql stable security definer set search_path = '' as $$
  select public.request_deadline(coalesce(min(public.package_friday(x)), min(x))) from unnest(p_days) x
$$;

-- What a request from this person on day p_start would cover. A call request leaves out the Monday before if someone
-- else already has it (they keep it). A Monday or Thursday whose Fri–Sun someone else already has is just that day:
-- it's left over from their weekend.
create function public.request_days(p_person uuid, p_type public.request_type, p_start date) returns date[]
language plpgsql stable security definer set search_path = '' as $$
declare f date := public.package_friday(p_start);
begin
  if p_type <> 'call' then return public.package_days(p_start, p_type); end if;
  if f is not null and public.block_friday(p_start) is null
     and exists (select 1 from public.assignments where day between f and f + 2 and person_id <> p_person) then
    return array[p_start];
  end if;
  return public.without_taken_monday(p_person, public.package_days(p_start, p_type));
end $$;

-- The same for whoever is signed in, so the day pop-up shows exactly what a request would cover.
create function public.request_covers(p_type public.request_type, p_start date) returns date[]
language sql stable security definer set search_path = '' as $$
  select public.request_days(public.my_person_id(), p_type, p_start)
$$;

-- ---------- One request per person per day ----------

-- The days of a request that are still the person's: all of them while it waits; once approved, the call days they
-- still have, or the time off they haven't given up. Mirrors liveDays in src/timeOff.js.
create function public.live_days(r public.requests) returns date[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x order by x), '{}') from unnest(r.days) x
   where r.status = 'pending'
      or (r.status in ('approved', 'withdrawal_pending') and case when r.type = 'call'
            then exists (select 1 from public.assignments a where a.day = x and a.person_id = r.person_id)
            else exists (select 1 from public.unavailable_days u where u.request_id = r.id and u.day = x) end)
$$;

-- Days in p_days this person already has another request for, or null if none. One request per day, whatever kind.
-- A vacation can overlap another vacation as long as it adds days, because that's how a vacation is extended.
create function public.request_clash(p_person uuid, p_type public.request_type, p_days date[], p_except uuid default null)
returns date[]
language plpgsql stable security definer set search_path = '' as $$
declare clash date[]; vac date[];
begin
  select array_agg(distinct x order by x) into clash
    from public.requests o, unnest(public.live_days(o)) x
   where o.person_id = p_person and o.id is distinct from p_except
     and o.status in ('pending', 'approved', 'withdrawal_pending')
     and not (p_type = 'vacation' and o.type = 'vacation')
     and x = any (p_days);
  if clash is null and p_type = 'vacation' then
    select array_agg(x) into vac
      from public.requests o, unnest(public.live_days(o)) x
     where o.person_id = p_person and o.id is distinct from p_except
       and o.type = 'vacation' and o.status in ('pending', 'approved', 'withdrawal_pending');
    if p_days <@ coalesce(vac, '{}') then clash := p_days; end if;
  end if;
  return clash;
end $$;

-- ---------- Blocked weekends (#27) ----------

-- This person's vacation days, from every approved request together.
create function public.vacation_days(p_person uuid) returns date[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct day order by day), '{}') from public.unavailable_days where person_id = p_person and reason = 'vacation'
$$;

-- Weekend days that adding p_days to this person's vacation would newly block.
create function public.newly_blocked(p_person uuid, p_days date[]) returns date[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x order by x), '{}')
    from unnest(public.blocked_weekend_days(public.vacation_days(p_person) || p_days)) x
   where not (x = any (public.blocked_weekend_days(public.vacation_days(p_person))))
$$;

-- Puts this person's blocked weekends right: every weekend around a full Mon–Fri week of their vacation days, except
-- days they're on call. Only today and later: what's past is past.
create function public.refresh_blocked_weekends(p_person uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare want date[];
begin
  select coalesce(array_agg(x), '{}') into want
    from unnest(public.blocked_weekend_days(public.vacation_days(p_person))) x
   where x >= public.today_local()
     and not exists (select 1 from public.assignments where day = x and person_id = p_person);
  delete from public.unavailable_days
   where person_id = p_person and reason = 'blackout' and day >= public.today_local() and not (day = any (want));
  insert into public.unavailable_days (person_id, day, reason)
  select p_person, x, 'blackout' from unnest(want) x
   where not exists (select 1 from public.unavailable_days where person_id = p_person and reason = 'blackout' and day = x);
end $$;

-- Whenever someone's vacation days or call days change, however that happens, their blocked weekends follow.
create function public.blocked_weekends_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who uuid[];
begin
  if tg_table_name = 'unavailable_days' then
    if tg_op = 'INSERT' then who := case when new.reason = 'vacation' then array[new.person_id] end;
    elsif tg_op = 'DELETE' then who := case when old.reason = 'vacation' then array[old.person_id] end;
    elsif 'vacation' in (old.reason, new.reason) then who := array[old.person_id, new.person_id];
    end if;
  elsif tg_op = 'INSERT' then who := array[new.person_id];
  elsif tg_op = 'DELETE' then who := array[old.person_id];
  elsif old.person_id is distinct from new.person_id then who := array[old.person_id, new.person_id];
  end if;
  perform public.refresh_blocked_weekends(p) from (select distinct unnest(who) as p) s where p is not null;
  return null;
end $$;

create trigger blocked_weekends_follow after insert or update or delete on public.assignments
  for each row execute function public.blocked_weekends_follow();
create trigger blocked_weekends_follow after insert or update or delete on public.unavailable_days
  for each row execute function public.blocked_weekends_follow();

-- ---------- What's past is past (#41) ----------

-- Nobody on a past day changes, whichever way someone tries: the website, or a sign-in writing to the table directly.
-- An empty past day can still be filled in, and the person on it confirmed. See the top of this file to fix a mistake.
create function public.keep_the_past() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  today date := public.today_local();
  d date;
begin
  if current_setting('call_schedule.change_past', true) = 'on' then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    if tg_table_name = 'unavailable_days' and new.day < today then d := new.day; end if;
  elsif tg_op = 'DELETE' then
    if old.day < today then d := old.day; end if;
  elsif least(old.day, new.day) < today
        and (new.day <> old.day or new.person_id <> old.person_id or to_jsonb(new) ->> 'reason' is distinct from to_jsonb(old) ->> 'reason') then
    d := least(old.day, new.day);
  end if;
  if d is not null then
    raise exception '% has passed, so it can''t be changed. What''s past is past.', to_char(d, 'Dy Mon FMDD');
  end if;
  return coalesce(new, old);
end $$;

create trigger keep_the_past before insert or update or delete on public.assignments
  for each row execute function public.keep_the_past();
create trigger keep_the_past before insert or update or delete on public.unavailable_days
  for each row execute function public.keep_the_past();

-- ---------- Notes for the scheduler (#48) ----------

-- What to know before approving a request that's waiting, or approving a denied one after all. One row per rule:
--   block: approving is refused. These are the rules the app enforces (see "The model" in #1).
--   note:  approving goes against a rule. The scheduler decides.
--   info:  what approving does.
-- The rule names are the ones in the README, so a note and the rules never disagree.
create function public.notes_for(r public.requests) returns table (rule text, level text, note text)
language plpgsql stable security definer set search_path = '' as $$
declare
  who text := (select initials from public.people where id = r.person_id);
  v_days date[] := case when r.type = 'call' then public.without_taken_monday(r.person_id, r.days) else r.days end;
  v_vac date[] := public.vacation_days(r.person_id);
  today date := public.today_local();
  x date[];
  y date[];
  t text;
  d date;
  f date;
begin
  -- Days that have passed (block)
  select array_agg(z order by z) into x from unnest(v_days) z where z < today;
  if x is not null then
    rule := 'Days that have passed'; level := 'block'; note := public.days_text(x) || ' already passed'; return next;
  end if;

  -- One request per day (block)
  x := public.request_clash(r.person_id, r.type, v_days, r.id);
  if x is not null then
    rule := 'One request per day'; level := 'block'; note := who || ' has another request that includes ' || public.days_text(x); return next;
  end if;

  if r.type = 'call' then
    -- One person per day (block)
    select string_agg(to_char(a.day, 'Dy Mon FMDD') || ' is already held by ' || p.initials, '; ' order by a.day) into t
      from public.assignments a join public.people p on p.id = a.person_id
     where a.day = any (v_days) and a.person_id <> r.person_id;
    if t is not null then rule := 'One person per day'; level := 'block'; note := t; return next; end if;

    -- Weekend package (note): the Monday before, kept by whoever has it
    select array_agg(z) into x from unnest(r.days) z where not (z = any (v_days));
    if x is not null then
      rule := 'Weekend package'; level := 'note';
      note := (select p.initials from public.assignments a join public.people p on p.id = a.person_id where a.day = x[1])
        || ' already has ' || public.days_text(x) || ' and keeps it; approving gives ' || who || ' the other days';
      return next;
    end if;

    -- Weekend package (note): a Monday or Thursday on its own, whose weekend isn't theirs
    foreach d in array v_days loop
      f := public.package_friday(d);
      continue when f is null or public.block_friday(d) is not null or f = any (v_days);
      select string_agg(distinct p.initials, ' and ' order by p.initials) into t
        from public.assignments a join public.people p on p.id = a.person_id where a.day between f and f + 2;
      continue when t = who;
      rule := 'Weekend package'; level := 'note';
      note := to_char(d, 'Dy Mon FMDD') || ' goes with the weekend of ' || to_char(f, 'Dy Mon FMDD') || ', which '
        || case when t is null then 'nobody has yet' when t like '% and %' then t || ' share' else t || ' has' end;
      return next;
    end loop;

    -- Day off (note)
    t := public.days_off_text(r.person_id, v_days);
    if t is not null then
      -- the weekends a vacation week stops blocking once these days come off it
      select array_agg(z order by z) into x
        from unnest(public.blocked_weekend_days(v_vac)) z
       where z >= today and not (z = any (v_days))
         and not (z = any (public.blocked_weekend_days(array(select w from unnest(v_vac) w where not (w = any (v_days))))));
      rule := 'Day off'; level := 'note';
      note := who || ' is ' || t || '. Approving puts ' || who || ' on call then, and only '
        || case when (select count(*) from public.days_off(r.person_id, v_days)) = 1 then 'that day comes' else 'those days come' end
        || ' off ' || who || '''s time off'
        || coalesce('. The weekends around that week open up too (' || public.days_text(x) || '), because it''s no longer a full week off', '');
      return next;
    end if;

    -- Others asked too (note)
    for t, x in
      select p.initials, array_agg(z order by z)
        from public.requests o join public.people p on p.id = o.person_id, unnest(o.days) z
       where o.type = 'call' and o.status = 'pending' and o.id <> r.id and o.person_id <> r.person_id and z = any (v_days)
       group by p.initials order by p.initials
    loop
      rule := 'Others asked too'; level := 'note'; note := t || ' also asked for ' || public.days_text(x); return next;
    end loop;
  else
    -- Swap first, then ask (block)
    select array_agg(day order by day) into x from public.assignments where person_id = r.person_id and day = any (v_days);
    if x is not null then
      rule := 'Swap first, then ask'; level := 'block';
      note := who || ' is on call ' || public.days_text(x) || '. They have to swap that call with someone before this can be approved';
      return next;
    end if;
    if r.type = 'vacation' then
      y := public.newly_blocked(r.person_id, v_days);
      select array_agg(day order by day) into x from public.assignments where person_id = r.person_id and day = any (y);
      if x is not null then
        rule := 'Swap first, then ask'; level := 'block';
        note := who || ' is on call ' || public.days_text(x) || ', in a weekend this vacation would block. They have to swap that call with someone before this can be approved';
        return next;
      end if;
      -- Vacation blackout (info)
      select array_agg(z order by z) into x from unnest(y) z where z >= today;
      if x is not null then
        rule := 'Vacation blackout'; level := 'info';
        note := 'Also keeps ' || who || ' off call ' || public.days_text(x) || ', the weekends around a full week off'
          || case when y is distinct from public.blocked_weekend_days(v_days) then ', counting the vacation ' || who || ' already has' else '' end;
        return next;
      end if;
    end if;
  end if;
end $$;

-- The same, for the approval card: [{rule, level, note}, ...], or [] if it fits the rules. Nothing for a request that
-- isn't waiting or denied.
create function public.approval_notes(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('rule', n.rule, 'level', n.level, 'note', n.note) order by n.i), '[]')
    from public.requests r, public.notes_for(r) with ordinality n (rule, level, note, i)
   where r.id = p_id and r.status in ('pending', 'denied') and public.my_person_id() is not null
$$;

-- Puts an approved request on the schedule, or says why it can't be. Returns the days it ended up covering.
-- Lock every row in people before calling this, so two approvals at the same moment can't both take a day.
create or replace function public.grant_request(r public.requests) returns date[]
language plpgsql security definer set search_path = '' as $$
declare blocked text;
begin
  select string_agg(n.note, '; ' order by n.i) into blocked
    from public.notes_for(r) with ordinality n (rule, level, note, i) where n.level = 'block';
  if blocked is not null then raise exception '%.', blocked; end if;
  if r.type = 'call' then
    r.days := public.without_taken_monday(r.person_id, r.days);  -- it may have been taken while this was waiting
    -- Approving call for someone who's off is the scheduler's decision (#48): those days come off their time off.
    delete from public.unavailable_days where person_id = r.person_id and day = any (r.days);
    -- A day they already have stays as it is, not marked as this request's, so taking the request back leaves it alone.
    insert into public.assignments (day, person_id, source, request_id)
    select x, r.person_id, 'committed', r.id from unnest(r.days) x order by x
    on conflict (day) do nothing;
  else
    -- The weekends a vacation blocks follow by themselves (blocked_weekends_follow).
    insert into public.unavailable_days (person_id, day, reason, request_id)
    select r.person_id, x, case when r.type = 'vacation' then 'vacation' else 'no_call' end::public.unavailable_reason, r.id
      from unnest(r.days) x;
  end if;
  return r.days;
end $$;

-- ---------- Making a request ----------
create or replace function public.submit_request(p_type public.request_type, p_start date, p_end date default null, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  v_days date[];
  v_role public.app_role;
  v_id uuid;
  v_friday date;
  v_deadline date;
  v_clash date[];
  v_call date[];
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;
  if p_start is null then raise exception 'Choose a day.'; end if;
  if p_end is not null and p_end < p_start then raise exception 'The end date is before the start date.'; end if;

  if p_type = 'vacation' then
    p_end := coalesce(p_end, p_start);
    select array_agg(g::date order by g) into v_days from generate_series(p_start, p_end, interval '1 day') g;
    v_role := case when public.person_has_role(me, 'vacation_scheduler') then 'call_scheduler' else 'vacation_scheduler' end;
  else
    if p_end <> p_start then raise exception 'Ask for one day or one weekend at a time.'; end if;
    v_days := public.request_days(me, p_type, p_start);
    v_friday := public.package_friday(p_start);
    v_deadline := public.days_deadline(v_days);
    if public.today_local() > v_deadline then
      raise exception 'Requests for % closed on %. Arrange a swap instead.',
        case when v_friday is null then to_char(p_start, 'FMMonth YYYY') else 'the weekend of ' || to_char(v_friday, 'Dy Mon FMDD') end,
        to_char(v_deadline, 'Mon FMDD');
    end if;
    v_role := case when public.person_has_role(me, 'call_scheduler') then 'vacation_scheduler' else 'call_scheduler' end;
  end if;

  select array_agg(x order by x) into v_clash from unnest(v_days) x where x < public.today_local();
  if v_clash is not null then
    raise exception '% already passed, so it can''t be asked for now.', public.days_text(v_clash);
  end if;

  -- one request at a time per person, so two quick clicks can't both pass the checks below
  perform 1 from public.people where id = me for update;
  if p_type = 'vacation' and v_days <@ (select coalesce(array_agg(x), '{}') from public.requests o, unnest(public.live_days(o)) x
                                         where o.person_id = me and o.type = 'vacation' and o.status in ('pending', 'approved', 'withdrawal_pending')) then
    raise exception 'You already have a vacation request for these days.';
  end if;
  v_clash := public.request_clash(me, p_type, v_days);
  if v_clash is not null then
    raise exception 'You already have a request that includes %. Delete or withdraw that one first.', public.days_text(v_clash);
  end if;

  -- Time off on a day you're already on call: find someone to take the call first, then ask.
  if p_type <> 'call' then
    select array_agg(day) into v_call from public.assignments where person_id = me and day = any (v_days);
    if v_call is not null then
      raise exception 'You''re on call %. Swap that call with someone first, then ask for the time off.', public.days_text(v_call);
    end if;
  end if;
  if p_type = 'vacation' then
    select array_agg(day) into v_call from public.assignments where person_id = me and day = any (public.newly_blocked(me, v_days));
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

-- ---------- Overruling: approving after all runs the same notes as any approval ----------
create or replace function public.overrule_request(p_id uuid, p_approve boolean, p_note text default null)
returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  me uuid := public.my_person_id();
  who text;
  new_status public.request_status := case when p_approve then 'approved' else 'denied' end;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if me is null or not (public.has_role('vacation_scheduler') or public.has_role('admin')) then
    raise exception 'Only PD or an admin can overrule a decision.';
  end if;
  if me = r.person_id then raise exception 'You can''t overrule a decision on your own request.'; end if;
  select initials into who from public.people where id = r.person_id;
  if r.type = 'vacation' and r.status in ('approved', 'withdrawal_pending') then
    raise exception 'Only % can give up an approved vacation.', who;
  end if;
  if not public.has_role('vacation_scheduler') and public.person_has_role(r.decided_by, 'vacation_scheduler') then
    raise exception 'PD made this decision, and PD''s decisions are final.';
  end if;
  if r.status is distinct from (case when p_approve then 'denied' else 'approved' end)::public.request_status then
    raise exception 'This request changed since you opened it. Refresh the page and look again.';
  end if;
  perform 1 from public.people order by id for no key update;

  if p_approve then
    r.days := public.grant_request(r);  -- refuses days that have passed, and another request on the same days
  elsif public.release_request(r) is null then
    raise exception 'There are no days left to open up. Each one has passed, is on the finished schedule, was swapped, or was already %''s before this request.', who;
  end if;

  update public.requests
     set status = new_status, days = r.days, decided_by = me, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = r.id;
  return new_status;
end $$;

-- ---------- Swaps can't include a day that has passed (#41) ----------
create or replace function public.propose_swap(p_to uuid, p_give date[], p_take date[] default '{}', p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id(); v_id uuid; v_past date[];
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;
  if p_to = me then raise exception 'Pick someone else to swap with.'; end if;
  if coalesce(cardinality(p_give), 0) = 0 then raise exception 'Pick at least one of your days.'; end if;
  if (select count(*) from public.assignments where day = any (p_give) and person_id = me) <> cardinality(p_give) then
    raise exception 'You can only give away days you are on call.';
  end if;
  if (select count(*) from public.assignments where day = any (coalesce(p_take, '{}')) and person_id = p_to) <> coalesce(cardinality(p_take), 0) then
    raise exception 'You can only take back days the other person is on call.';
  end if;
  select array_agg(x order by x) into v_past from unnest(p_give || coalesce(p_take, '{}')) x where x < public.today_local();
  if v_past is not null then raise exception '% already passed, so it can''t be swapped.', public.days_text(v_past); end if;
  insert into public.swaps (from_person, to_person, give_days, take_days, note)
  values (me, p_to, p_give, coalesce(p_take, '{}'), nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.respond_swap(p_id uuid, p_accept boolean, p_give_up date[] default '{}') returns public.swap_status
language plpgsql security definer set search_path = '' as $$
declare
  s public.swaps;
  unseen date[];
  v_past date[];
begin
  select * into s from public.swaps where id = p_id for update;
  if not found or s.to_person is distinct from public.my_person_id() then raise exception 'Swap not found.'; end if;
  if s.status <> 'proposed' then raise exception 'This swap is no longer open.'; end if;
  if not p_accept then
    update public.swaps set status = 'declined', responded_at = now() where id = p_id;
    return 'declined';
  end if;
  select array_agg(x order by x) into v_past from unnest(s.give_days || s.take_days) x where x < public.today_local();
  if v_past is not null then
    raise exception '% already passed, so this swap can''t go through. Decline it instead.', public.days_text(v_past);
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
  -- Blocked weekends follow by themselves: a week that's no longer full stops blocking them.
  delete from public.unavailable_days
   where (person_id = s.to_person and day = any (s.give_days))
      or (person_id = s.from_person and day = any (s.take_days));
  update public.assignments set person_id = s.to_person, swap_id = s.id, updated_at = now() where day = any (s.give_days);
  update public.assignments set person_id = s.from_person, swap_id = s.id, updated_at = now() where day = any (s.take_days);
  update public.swaps set status = 'confirmed', responded_at = now() where id = p_id;
  return 'confirmed';
end $$;

-- ---------- Entering the confirmed schedule (admin or call scheduler) ----------
-- p_rows: [{"day": "2027-01-01", "initials": "JG"}, ...]
-- A past day can be filled in, or the person on it confirmed, but not switched to someone else (#41).
create or replace function public.import_confirmed(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  row jsonb; d date; p uuid; prev record; n int := 0; mismatches jsonb := '[]'::jsonb;
  waiting text;
  off text;
  switched text;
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

  select string_agg(format('• %s: %s is on it, so it can''t be switched to %s', to_char(a.day, 'Dy Mon FMDD'), pp.initials, upper(x->>'initials')),
                    E'\n' order by a.day) into switched
    from jsonb_array_elements(p_rows) x
    join public.assignments a on a.day = (x->>'day')::date
    join public.people pp on pp.id = a.person_id
   where a.day < public.today_local() and pp.initials <> upper(x->>'initials');

  if waiting is not null or off is not null or switched is not null then
    raise exception '%', concat_ws(E'\n', 'Nothing was saved.',
      'These requests need a decision first:' || E'\n' || waiting,
      'These people are on call on a day they''re off:' || E'\n' || off,
      'These days have passed:' || E'\n' || switched);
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

-- ---------- Access ----------
-- Helpers that skip the checks: nobody using the website can call them.
revoke execute on function public.request_days(uuid, public.request_type, date), public.live_days(public.requests),
  public.request_clash(uuid, public.request_type, date[], uuid), public.vacation_days(uuid), public.newly_blocked(uuid, date[]),
  public.refresh_blocked_weekends(uuid), public.blocked_weekends_follow(), public.keep_the_past(), public.notes_for(public.requests)
  from public, anon, authenticated;
-- What the screens ask about. They reveal nothing a signed-in person can't already read.
revoke execute on function public.package_friday(date), public.request_covers(public.request_type, date), public.approval_notes(uuid)
  from public, anon;
grant execute on function public.package_friday(date), public.request_covers(public.request_type, date), public.approval_notes(uuid)
  to authenticated;

-- Put everyone's blocked weekends right under the new rule.
select public.refresh_blocked_weekends(id) from public.people;
