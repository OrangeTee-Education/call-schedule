-- #40 Vacation on the calendar (plan agreed with Matt, Dec 21, 2026).
--
-- 1. Blocked weekends. A vacation Monday blocks the Fri–Sun before it, and a vacation Friday blocks the Sat–Sun after
--    it, for any vacation. Holidays don't extend this. (Before: only a full Mon–Fri week blocked anything, #27.)
-- 2. Call in a weekend next to a vacation no longer stops the request. They keep that call, and the scheduler gets a
--    note. If they swap it away, that day is blocked (blocked_weekends_follow, unchanged).
-- 3. The day after a call is already off, so asking for just that day is refused: there's nothing to ask for.
-- 4. Call on a vacation day still has to go first. Someone who asked to withdraw that call can ask for the vacation too:
--    two requests, and the vacation can't be approved until the call is released.
-- 5. Extending a vacation saves only the new days, so each vacation day belongs to one request.
-- 6. Giving back one day (give_back_day) makes that day a request of its own, so each day is decided on its own.
--    split_request does the splitting, for #54 (a scheduler taking days back) to reuse.
--
-- 7. Vacation is a list of days, each clicked once, so it can skip days (Matt, Dec 22, 2026): submit_request's p_days.
--
-- Works with the website as it was before this change, so it can go live just before the site is published.
-- submit_request, notes_for, request_clash, grant_request and withdraw_request are otherwise unchanged.

-- ---------- Blocked weekends ----------
-- The weekend days next to a Monday or Friday in p_days. Mirrors blockedWeekendDays in src/dates.js.
create or replace function public.blocked_weekend_days(p_days date[]) returns date[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct x order by x), '{}')
    from unnest(p_days) m,
         unnest(case extract(isodow from m) when 1 then array[m - 3, m - 2, m - 1] when 5 then array[m + 1, m + 2] end) x
   where not (x = any (p_days))
$$;

-- Weekend days that open up when these days come off this person's vacation, from today on.
create function public.weekends_opened(p_person uuid, p_days date[]) returns date[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(u.day order by u.day), '{}')
    from public.unavailable_days u
   where u.person_id = p_person and u.reason = 'blackout' and u.day >= public.today_local()
     and not (u.day = any (public.blocked_weekend_days(array(
           select v from unnest(public.vacation_days(p_person)) v where not (v = any (p_days))))))
$$;

-- Call days this person asked to withdraw that a scheduler can still release: not yet on a finished schedule, still
-- theirs, and still to come. The same days as release_request.
create function public.days_being_released(p_person uuid) returns date[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(a.day order by a.day), '{}')
    from public.assignments a join public.requests q on q.id = a.request_id
   where a.person_id = p_person and q.person_id = p_person and q.type = 'call' and q.status = 'withdrawal_pending'
     and a.source = 'committed' and a.day >= public.today_local()
$$;

-- ---------- One request per day ----------
-- As before, but a call they asked to withdraw doesn't stand in the way of asking for vacation.
create or replace function public.request_clash(p_person uuid, p_type public.request_type, p_days date[], p_except uuid default null)
returns date[]
language plpgsql stable security definer set search_path = '' as $$
declare clash date[]; vac date[];
begin
  select array_agg(distinct x order by x) into clash
    from public.requests o, unnest(public.live_days(o)) x
   where o.person_id = p_person and o.id is distinct from p_except
     and o.status in ('pending', 'approved', 'withdrawal_pending')
     and not (p_type = 'vacation' and o.type = 'vacation')
     and not (p_type = 'vacation' and o.type = 'call' and o.status = 'withdrawal_pending')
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

-- ---------- Making a request ----------
-- Vacation can now be a list of days, p_days, with gaps in it. A first and last day still works, for the site as it was.
drop function public.submit_request(public.request_type, date, date, text);
create function public.submit_request(p_type public.request_type, p_start date default null, p_end date default null, p_note text default null,
  p_days date[] default null)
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
  v_held text;
  v_have date[];
  v_going date[];
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;
  if p_days is not null then
    if p_type <> 'vacation' then raise exception 'Ask for one day or one weekend at a time.'; end if;
    select array_agg(distinct x order by x) into v_days from unnest(p_days) x where x is not null;
  end if;
  if p_start is null and v_days is null then raise exception 'Choose a day.'; end if;
  if p_end is not null and p_end < p_start then raise exception 'The end date is before the start date.'; end if;

  if p_type = 'vacation' then
    if v_days is null then
      select array_agg(g::date order by g) into v_days from generate_series(p_start, coalesce(p_end, p_start), interval '1 day') g;
    end if;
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
    -- #35: a day someone already holds is theirs. Getting it is a swap with them, not a request to the schedulers.
    if p_type = 'call' then
      select string_agg(format('%s already has %s', initials, public.days_text(days)), '; ' order by days[1]) into v_held
        from (select p.initials, array_agg(a.day order by a.day) as days
                from public.assignments a join public.people p on p.id = a.person_id
               where a.day = any (v_days) and a.person_id <> me
               group by p.initials) h;
      if v_held is not null then
        raise exception '%. A day someone already has can''t be requested: ask them to swap instead.', v_held;
      end if;
    end if;
    v_role := case when public.person_has_role(me, 'call_scheduler') then 'vacation_scheduler' else 'call_scheduler' end;
  end if;

  -- one request at a time per person, so two quick clicks can't both pass the checks below
  perform 1 from public.people where id = me for update;
  if p_type = 'vacation' then
    -- Only the days that are new (#40), so each vacation day belongs to one request and can be given back on its own.
    select coalesce(array_agg(x), '{}') into v_have from public.requests o, unnest(public.live_days(o)) x
     where o.person_id = me and o.type = 'vacation' and o.status in ('pending', 'approved', 'withdrawal_pending');
    if v_days <@ v_have then raise exception 'You already have a vacation request for these days.'; end if;
    select array_agg(x order by x) into v_days from unnest(v_days) x where not (x = any (v_have));
    v_going := public.days_being_released(me);
  end if;

  select array_agg(x order by x) into v_clash from unnest(v_days) x where x < public.today_local();
  if v_clash is not null then
    raise exception '% already passed, so it can''t be asked for now.', public.days_text(v_clash);
  end if;

  v_clash := public.request_clash(me, p_type, v_days);
  if v_clash is not null then
    raise exception 'You already have a request that includes %. Delete or withdraw that one first.', public.days_text(v_clash);
  end if;

  -- #60: post-call. Two weekends in a row can be asked for, and the scheduler gets a note.
  if p_type = 'call' then
    select string_agg(case when c.only_thursday
             then format('You''re on call %s, and %s would make you post-call then. Swap those days with someone first, then ask.',
                         public.days_text(c.weekend), to_char(c.thursday, 'Dy Mon FMDD'))
             else format('You''re on call %s, so you''re post-call %s. Swap that Thursday with someone first, then ask.',
                         to_char(c.thursday, 'Dy Mon FMDD'), public.days_text(array[c.thursday + 1, c.thursday + 2, c.thursday + 3])) end,
             ' ' order by c.thursday) into v_held
      from public.post_call(me, v_days) c where not c.two_weekends;
    if v_held is not null then raise exception '%', v_held; end if;
  end if;

  -- Time off on a day you're already on call: that call has to go first. For vacation, asking to withdraw it is enough
  -- to ask (#40): the schedulers then have two requests, and notes_for holds the vacation until the call is released.
  if p_type <> 'call' then
    select array_agg(day order by day) into v_call from public.assignments
     where person_id = me and day = any (v_days) and not (day = any (coalesce(v_going, '{}')));
    if v_call is not null then
      raise exception 'You''re on call %. Swap that call with someone first, then ask for the time off.%', public.days_text(v_call),
        case when p_type = 'vacation' and exists (select 1 from public.assignments a join public.requests q on q.id = a.request_id
                                                   where a.day = any (v_call) and a.source = 'committed' and q.person_id = me and q.status = 'approved'
                                                     and public.today_local() <= public.days_deadline(q.days))
             then ' Or, if it came from your own request, ask to withdraw that request, then ask for the vacation.' else '' end;
    end if;
  end if;
  -- The day after a call is already off. (Call in a weekend next to the vacation is a note for the scheduler: notes_for.)
  if p_type = 'vacation' and cardinality(v_days) = 1
     and exists (select 1 from public.assignments where person_id = me and day = v_days[1] - 1 and not (day = any (v_going))) then
    raise exception 'You''re on call %, so you''re post-call and already off %. There''s nothing to ask for.',
      to_char(v_days[1] - 1, 'Dy Mon FMDD'), to_char(v_days[1], 'Dy Mon FMDD');
  end if;

  insert into public.requests (person_id, type, days, note, approver_role)
  values (me, p_type, v_days, nullif(trim(p_note), ''), v_role)
  returning id into v_id;
  perform public.email_new_request(v_id);
  return v_id;
end $$;

-- ---------- Notes for the scheduler ----------
create or replace function public.notes_for(r public.requests) returns table (rule text, level text, note text)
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
  v_going date[] := public.days_being_released(r.person_id);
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

    -- Post-call (note, #60)
    for t in
      select case when c.only_thursday
               then format('%s is on call %s, and %s would make %s post-call then', who, public.days_text(c.weekend), to_char(c.thursday, 'Dy Mon FMDD'), who)
               else format('%s is on call %s, so %s is post-call %s', who, to_char(c.thursday, 'Dy Mon FMDD'), who,
                           public.days_text(array[c.thursday + 1, c.thursday + 2, c.thursday + 3])) end
        from public.post_call(r.person_id, v_days) c order by c.thursday
    loop
      rule := 'Post-call'; level := 'note'; note := t; return next;
    end loop;

    -- Day off (note)
    t := public.days_off_text(r.person_id, v_days);
    if t is not null then
      -- the weekends the vacation stops blocking once these days come off it
      select array_agg(z order by z) into x
        from unnest(public.blocked_weekend_days(v_vac)) z
       where z >= today and not (z = any (v_days))
         and not (z = any (public.blocked_weekend_days(array(select w from unnest(v_vac) w where not (w = any (v_days))))));
      rule := 'Day off'; level := 'note';
      note := who || ' is ' || t || '. Approving puts ' || who || ' on call then, and only '
        || case when (select count(*) from public.days_off(r.person_id, v_days)) = 1 then 'that day comes' else 'those days come' end
        || ' off ' || who || '''s time off'
        || coalesce('. That also opens ' || public.days_text(x) || ', because the vacation day next to it comes off', '');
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
    -- Release the call first (block, #40): they asked to withdraw this call, and for the vacation too
    if r.type = 'vacation' then
      select array_agg(z order by z) into x from unnest(v_days) z where z = any (v_going);
      if x is not null then
        rule := 'Release the call first'; level := 'block';
        note := who || ' asked to withdraw the call on ' || public.days_text(x) || '. Release that call first, then this can be approved';
        return next;
      end if;
    end if;
    -- Swap first, then ask (block)
    select array_agg(day order by day) into x from public.assignments
     where person_id = r.person_id and day = any (v_days) and not (r.type = 'vacation' and day = any (v_going));
    if x is not null then
      rule := 'Swap first, then ask'; level := 'block';
      note := who || ' is on call ' || public.days_text(x) || '. They have to swap that call with someone before this can be approved';
      return next;
    end if;
    if r.type = 'vacation' then
      y := public.newly_blocked(r.person_id, v_days);
      -- Call in a weekend next to the vacation (note, #40): they keep it
      select array_agg(day order by day) into x from public.assignments
       where person_id = r.person_id and day = any (y) and day >= today and not (day = any (v_going));
      if x is not null then
        rule := 'Vacation blackout'; level := 'note';
        note := who || ' is on call ' || public.days_text(x) || ', next to this vacation, and keeps that call';
        return next;
      end if;
      -- Vacation blackout (info)
      select array_agg(z order by z) into x from unnest(y) z where z >= today and not (z = any (coalesce(x, '{}')));
      if x is not null then
        rule := 'Vacation blackout'; level := 'info';
        note := 'Also keeps ' || who || ' off call ' || public.days_text(x) || ', next to a Monday or Friday off';
        return next;
      end if;
    end if;
  end if;
end $$;

-- ---------- Approving ----------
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
    -- A denied vacation approved after all can overlap one approved since. Each day stays with one request (#40).
    if r.type = 'vacation' then
      select array_agg(x order by x) into r.days from unnest(r.days) x where not (x = any (public.vacation_days(r.person_id)));
    end if;
    -- The weekends a vacation blocks follow by themselves (blocked_weekends_follow).
    insert into public.unavailable_days (person_id, day, reason, request_id)
    select r.person_id, x, case when r.type = 'vacation' then 'vacation' else 'no_call' end::public.unavailable_reason, r.id
      from unnest(r.days) x;
  end if;
  return r.days;
end $$;

-- ---------- Asking to withdraw: vacation says which days, and what opens ----------
create or replace function public.withdraw_request(p_id uuid) returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare r public.requests; new_status public.request_status; v_deadline date; who text; v_days date[]; v_opens date[];
begin
  select * into r from public.requests where id = p_id for update;
  if not found or r.person_id is distinct from public.my_person_id() then raise exception 'Request not found.'; end if;
  if r.status = 'pending' then new_status := 'withdrawn';
  elsif r.status = 'approved' then
    if r.type = 'call' then
      v_deadline := public.days_deadline(r.days);
      if public.today_local() > v_deadline then
        raise exception 'The deadline for this call was %. Arrange a swap instead.', to_char(v_deadline, 'Mon FMDD');
      end if;
      if exists (select 1 from public.assignments where request_id = r.id and person_id = r.person_id and source = 'confirmed')
         and not exists (select 1 from public.assignments where request_id = r.id and person_id = r.person_id and source = 'committed') then
        raise exception 'This call is already on the finished schedule. Arrange a swap instead.';
      end if;
    end if;
    new_status := 'withdrawal_pending';  -- the scheduler must release the days
  else raise exception 'This request can''t be withdrawn.'; end if;
  if r.type = 'vacation' and new_status = 'withdrawal_pending'
     and not exists (select 1 from unnest(public.live_days(r)) x where x >= public.today_local()) then
    raise exception 'There are no days left to give back. What''s past is past.';
  end if;
  update public.requests set status = new_status where id = p_id;

  -- #6: a request still waiting just drops off the schedulers' list. An approved one needs one of them.
  if new_status = 'withdrawal_pending' then
    select initials into who from public.people where id = r.person_id;
    if r.type = 'vacation' then
      select array_agg(x order by x) into v_days from unnest(public.live_days(r)) x where x >= public.today_local();
      v_opens := public.weekends_opened(r.person_id, v_days);
      perform public.email_schedulers('withdrawals',
        format('Call schedule: %s asks to give back vacation, %s', who, public.days_text(v_days)),
        format('%s asks to give back these vacation days: %s.%s Release them to put %s back on the list for call, or keep them as they are.',
          who, public.days_text(v_days),
          case when cardinality(v_opens) > 0 then ' That also opens ' || public.days_text(v_opens) || ', which the vacation blocks now.' else '' end, who),
        r.id, r.person_id, array[r.person_id]);
      return new_status;
    end if;
    perform public.email_schedulers('withdrawals',
      format('Call schedule: %s asks to withdraw an approved %s request', who, public.kind_text(r.type)),
      format('%s asks to withdraw their approved %s request for %s. Release the days to take it off the schedule, or keep it as it is.',
        who, public.kind_text(r.type), public.days_text(r.days)),
      r.id, r.person_id, array[r.person_id]);
  end if;
  return new_status;
end $$;

-- ---------- Giving back one day ----------
-- Moves some of an approved vacation's days into an approved request of their own, and returns its id. The days stay off
-- throughout. No checks: the functions that call it make them.
create function public.split_request(r public.requests, p_days date[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.requests (person_id, type, days, note, status, approver_role, decided_by, decided_at)
  values (r.person_id, r.type, array(select x from unnest(p_days) x order by x), r.note, r.status, r.approver_role, r.decided_by, r.decided_at)
  returning id into v_id;
  update public.requests set days = array(select x from unnest(r.days) x where not (x = any (p_days)) order by x) where id = r.id;
  update public.unavailable_days set request_id = v_id where request_id = r.id and day = any (p_days);
  return v_id;
end $$;

-- Asks to give back one day of your approved vacation. Returns the request the schedulers decide: that day on its own.
create function public.give_back_day(p_id uuid, p_day date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare r public.requests; v_id uuid;
begin
  select * into r from public.requests where id = p_id for update;
  if not found or r.person_id is distinct from public.my_person_id() then raise exception 'Request not found.'; end if;
  if r.type <> 'vacation' or r.status <> 'approved' or not coalesce(p_day = any (public.live_days(r)), false) then
    raise exception '% isn''t part of an approved vacation of yours any more. Refresh the page and look again.', to_char(p_day, 'Dy Mon FMDD');
  end if;
  if p_day < public.today_local() then
    raise exception '% has passed, so it can''t be given back. What''s past is past.', to_char(p_day, 'Dy Mon FMDD');
  end if;
  perform 1 from public.people where id = r.person_id for no key update;
  v_id := case when cardinality(r.days) = 1 then r.id else public.split_request(r, array[p_day]) end;
  perform public.withdraw_request(v_id);  -- marks it, and emails the schedulers
  return v_id;
end $$;

-- ---------- Access ----------
revoke execute on function public.weekends_opened(uuid, date[]), public.days_being_released(uuid),
  public.split_request(public.requests, date[]) from public, anon, authenticated;
revoke execute on function public.give_back_day(uuid, date), public.submit_request(public.request_type, date, date, text, date[]) from public, anon;
grant execute on function public.give_back_day(uuid, date), public.submit_request(public.request_type, date, date, text, date[]) to authenticated;

-- Put everyone's blocked weekends right under the new rule.
select public.refresh_blocked_weekends(id) from public.people;
