-- #62 Post-call: nobody is on call the day after a call (plan agreed with Matt, Dec 22, 2026).
--
-- The day after any call you're off, and can't be put on call again. This widens #60, which covered only Thursdays:
--   • A call closes the next day. If that day belongs to a block, the whole block is closed: a Thursday closes the
--     Fri–Sun after it (#60), holiday Monday included, and a Wednesday closes Thanksgiving Thu–Sun.
--   • Inside one block nothing is closed: Fri–Sun, a holiday weekend's Fri–Mon, and Thanksgiving's Thu–Sun are each
--     worked by one person. The day after the block is closed.
--
-- Still worked out from the schedule each time (post_call) and never stored, so it moves when the call does.
--   • Building a month: save_month refuses it. Only the days being changed are checked.
--   • Asking for call: always allowed now, on any day. #60 refused it next to a Thursday that wasn't part of two
--     weekends in a row. The scheduler gets a note.
--   • Approving, and approving a denied request after all: a note (notes_for). The scheduler decides.
--   • Swaps: a warning on the screen. The two people decide, so respond_swap doesn't change.
--
-- Works with the website as it was before this change, so it can go live just before the site is published.
-- submit_request, notes_for and save_month are otherwise unchanged. Apply it after 20261222000001 (#40).

-- ---------- The rule ----------
-- The days a call on d closes to the same person. Mirrors postCallDays in src/postCall.js.
create function public.post_call_days(d date) returns date[]
language sql stable security definer set search_path = '' as $$
  select case when d = any (b) then '{}' else b end from public.package_days(d + 1, 'no_call') b
$$;

-- Each call this person would have with more call in the days it closes, if they take p_new and lose p_gone.
-- Only what the change adds: a clash that's already on the schedule isn't listed again.
--   call       the call that makes them post-call
--   days       their call in the days it closes
--   closed     every day it closes
--   only_call  that call is what's being added, next to days they already have
-- Mirrors postCallClashes in src/postCall.js.
drop function public.post_call(uuid, date[], date[]);
create function public.post_call(p_person uuid, p_new date[], p_gone date[] default '{}')
returns table (call date, days date[], closed date[], only_call boolean)
language sql stable security definer set search_path = '' as $$
  with had as (select a.day from public.assignments a where a.person_id = p_person and not (a.day = any (p_gone))),
       added as (select x as day from unnest(p_new) x except select h.day from had h),
       has as (select h.day from had h union select d.day from added d)
  select t.day, w.days, c.closed, not (w.days && array(select d.day from added d))
    from has t, lateral (select public.post_call_days(t.day) as closed) c,
         lateral (select array_agg(h.day order by h.day) as days from has h where h.day = any (c.closed)) w
   where w.days is not null and (w.days || t.day) && array(select d.day from added d)
$$;
revoke execute on function public.post_call_days(date), public.post_call(uuid, date[], date[]) from public, anon, authenticated;

-- ---------- Making a request ----------
-- As before, without the refusal next to a Thursday call.
create or replace function public.submit_request(p_type public.request_type, p_start date default null, p_end date default null, p_note text default null,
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

    -- Post-call (note, #60 and #62)
    for t in
      select case when c.only_call
               then format('%s is on call %s, and %s would make %s post-call then', who, public.days_text(c.days), to_char(c.call, 'Dy Mon FMDD'), who)
               else format('%s is on call %s, so %s is post-call %s', who, to_char(c.call, 'Dy Mon FMDD'), who, public.days_text(c.closed)) end
        from public.post_call(r.person_id, v_days) c order by c.call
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

-- ---------- Saving a month ----------
create or replace function public.save_month(p_month date, p_days jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  my_initials text := (select initials from public.people where id = me);
  m date := date_trunc('month', p_month)::date;
  m_name text := to_char(date_trunc('month', p_month), 'FMMonth YYYY');
  v_days date[] := public.month_days(p_month);
  bad text; open_days text; waiting text; off text; post_call text; passed text; swapped text;
  n_changed int; v_moved jsonb; v_emailed text[] := '{}';
  r record;
begin
  if me is null or not public.is_scheduler() then raise exception 'Only PC, PD or MW can save a month.'; end if;
  if jsonb_typeof(p_days) is distinct from 'object' then raise exception 'A month is a list of days.'; end if;
  select string_agg(k, ', ') into bad from jsonb_object_keys(p_days) k
   where k !~ '^\d{4}-\d{2}-\d{2}$' or not (k::date = any (v_days));
  if bad is not null then raise exception '% isn''t part of %.', bad, m_name; end if;
  select string_agg(value, ', ') into bad from jsonb_each_text(p_days)
   where value !~ '^[0-9a-f-]{36}$' or not exists (select 1 from public.people where id::text = value);
  if bad is not null then raise exception 'Nobody has the id %.', bad; end if;

  perform 1 from public.people order by id for no key update;

  -- The month as it would be saved: one row per day, with who has it now and who would have it.
  create temp table if not exists pg_temp.month_plan (day date primary key, now_person uuid, new_person uuid,
    source public.assignment_source, request_id uuid, swap_id uuid) on commit drop;
  truncate pg_temp.month_plan;
  insert into pg_temp.month_plan
  select x, a.person_id, coalesce((p_days ->> x::text)::uuid, a.person_id), a.source, a.request_id, a.swap_id
    from unnest(v_days) x left join public.assignments a on a.day = x;

  select public.days_text(array_agg(day)) into open_days from pg_temp.month_plan where new_person is null;

  -- Housekeeping: every waiting request that touches the month. A vacation also touches the weekends it would block.
  select string_agg(format('• %s: %s %s', pp.initials,
                           case when q.status = 'withdrawal_pending' then 'withdraw ' else '' end
                             || case q.type when 'no_call' then 'no call' else q.type::text end,
                           public.days_text(q.days)),
                    E'\n' order by q.days[1], pp.initials) into waiting
    from public.requests q join public.people pp on pp.id = q.person_id
   where q.status in ('pending', 'withdrawal_pending')
     and (q.days || case when q.type = 'vacation' then public.blocked_weekend_days(q.days) else '{}' end) && v_days;

  -- Nobody goes on call on a day they're off. Only the days that change are checked: someone already on a day
  -- (an approved call, say) came off their time off then.
  select string_agg(format('• %s is %s', initials, public.days_off_text(id, days)), E'\n' order by initials) into off
    from (select pp.id, pp.initials, array_agg(mp.day) as days
            from pg_temp.month_plan mp join public.people pp on pp.id = mp.new_person
           where mp.new_person is distinct from mp.now_person
           group by pp.id, pp.initials) s
   where public.days_off_text(id, days) is not null;

  -- Post-call (#60, #62): nobody goes on call the day after a call, or the day before one they have, except inside a
  -- block. Again only the days that change are checked, so call that was asked for and approved doesn't hold up the month.
  select string_agg(format('• %s: on call %s, then %s', s.initials, to_char(c.call, 'Dy Mon FMDD'), public.days_text(c.days)),
                    E'\n' order by c.call, s.initials) into post_call
    from (select pp.id, pp.initials, array_agg(mp.day) as days,
                 array(select g.day from pg_temp.month_plan g where g.now_person = pp.id and g.new_person <> pp.id) as gone
            from pg_temp.month_plan mp join public.people pp on pp.id = mp.new_person
           where mp.new_person is distinct from mp.now_person
           group by pp.id, pp.initials) s, public.post_call(s.id, s.days, s.gone) c;

  select string_agg(format('• %s: %s is on it, so it can''t be switched to %s', to_char(mp.day, 'Dy Mon FMDD'), a.initials, b.initials),
                    E'\n' order by mp.day) into passed
    from pg_temp.month_plan mp join public.people a on a.id = mp.now_person join public.people b on b.id = mp.new_person
   where mp.day < public.today_local() and mp.new_person <> mp.now_person;

  select string_agg(format('• %s: %s has it from a swap, so it stays with %s', to_char(mp.day, 'Dy Mon FMDD'), a.initials, a.initials),
                    E'\n' order by mp.day) into swapped
    from pg_temp.month_plan mp join public.people a on a.id = mp.now_person
   where mp.swap_id is not null and mp.new_person <> mp.now_person and mp.day >= public.today_local();

  if open_days is not null or waiting is not null or off is not null or post_call is not null or passed is not null or swapped is not null then
    raise exception '%', concat_ws(E'\n', format('Nothing was saved. %s isn''t ready yet.', m_name),
      'These days are still open: ' || open_days,
      'These requests need a decision first:' || E'\n' || waiting,
      'These people are on call on a day they''re off:' || E'\n' || off,
      'These people would be on call while they''re post-call:' || E'\n' || post_call,
      'These days have passed:' || E'\n' || passed,
      'These days came from a swap:' || E'\n' || swapped);
  end if;

  -- Days taken from someone who had them, before they change.
  select coalesce(jsonb_agg(jsonb_build_object('day', mp.day, 'from', a.initials, 'to', b.initials) order by mp.day), '[]')
    into v_moved
    from pg_temp.month_plan mp join public.people a on a.id = mp.now_person join public.people b on b.id = mp.new_person
   where mp.new_person <> mp.now_person;
  select count(*) into n_changed from pg_temp.month_plan where new_person is distinct from now_person;

  -- Tell each person who loses days, and whoever approved the request those days came from.
  -- Each email follows that person's "When one of my requests is approved or denied" setting (email_person checks it,
  -- and never emails whoever is saving).
  for r in
    select pp.id, pp.initials,
           string_agg(format('%s (now %s)', to_char(mp.day, 'Dy Mon FMDD'), b.initials), ', ' order by mp.day) as days,
           bool_or(mp.request_id is not null) as from_request,
           bool_or(mp.source = 'committed' and mp.request_id is null) as from_signup
      from pg_temp.month_plan mp join public.people pp on pp.id = mp.now_person join public.people b on b.id = mp.new_person
     where mp.new_person <> mp.now_person
     group by pp.id, pp.initials
  loop
    if public.email_person(r.id, 'decisions', format('Call schedule: a change to your %s call days', m_name),
        format(E'%s changed the %s call schedule, and these days are no longer yours:\n\n%s\n\n%sIf you''d like to talk it over, get in touch with %s.',
          my_initials, m_name, r.days,
          case when r.from_request then E'They came from your approved call request.\n\n'
               when r.from_signup then E'They came from the holiday sign-up.\n\n' else '' end,
          my_initials), null, me) then
      v_emailed := v_emailed || r.initials;
    end if;
  end loop;
  for r in
    select ap.id, ap.initials, string_agg(distinct who.initials, ', ') as whose,
           string_agg(format('%s (%s to %s)', to_char(mp.day, 'Dy Mon FMDD'), who.initials, b.initials), ', ' order by mp.day) as days
      from pg_temp.month_plan mp
      join public.requests q on q.id = mp.request_id
      join public.people ap on ap.id = q.decided_by
      join public.people who on who.id = mp.now_person
      join public.people b on b.id = mp.new_person
     where mp.new_person <> mp.now_person and q.decided_by <> me and q.decided_by <> mp.now_person
     group by ap.id, ap.initials
  loop
    if public.email_person(r.id, 'decisions', format('Call schedule: %s moved days you approved', my_initials),
        format(E'%s changed the %s call schedule and moved days from a call request you approved for %s:\n\n%s',
          my_initials, m_name, r.whose, r.days), null, me) then
      v_emailed := v_emailed || r.initials;
    end if;
  end loop;

  -- Save: every day of the month is confirmed. A day that keeps its person keeps where it came from.
  insert into public.assignments (day, person_id, source)
  select day, new_person, 'confirmed' from pg_temp.month_plan
  on conflict (day) do update
    set person_id = excluded.person_id, source = 'confirmed', updated_at = now(),
        request_id = case when public.assignments.person_id = excluded.person_id then public.assignments.request_id end,
        swap_id = case when public.assignments.person_id = excluded.person_id then public.assignments.swap_id end
    where public.assignments.person_id is distinct from excluded.person_id or public.assignments.source <> 'confirmed';

  insert into public.month_saves (month, saved_by, changed, moved) values (m, me, n_changed, v_moved);
  delete from public.month_drafts where person_id = me and month = m;
  return jsonb_build_object('saved', cardinality(v_days), 'changed', n_changed, 'moved', v_moved,
    'emailed', to_jsonb(array(select distinct unnest(v_emailed) order by 1)));
end $$;
