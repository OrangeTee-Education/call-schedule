-- #88 One set of names for people: call takers, schedulers and the chair (plan agreed with Matt, Dec 26, 2026).
--
-- Only words change. Each function below is the newest version, copied whole, with only its messages reworded, so who may
-- do what is the same as before. The chair is still whoever has the vacation_scheduler role (#43 gives it one of its own).
-- The website as it was keeps working, so this can go live any time before the site is published.

-- From 20261221000001_emails.sql.
create or replace function public.decide_account(p_id uuid, p_approve boolean, p_initials text default null, p_note text default null)
returns public.account_request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.account_requests;
  v_initials text;
  p public.people;
begin
  if not public.is_scheduler() then raise exception 'Only a scheduler can approve accounts.'; end if;
  select * into r from public.account_requests where id = p_id for update;
  if not found then raise exception 'Account request not found.'; end if;
  if r.status <> 'pending' then raise exception 'This account request has already been decided.'; end if;

  if p_approve then
    v_initials := upper(trim(coalesce(nullif(p_initials, ''), r.initials)));
    if v_initials is null or v_initials !~ '^[A-Z]{2,3}$' then
      raise exception 'Initials must be 2 or 3 letters.';
    end if;
    select * into p from public.people where initials = v_initials;
    if found then
      if p.auth_user_id is not null and p.auth_user_id <> r.auth_user_id then
        raise exception '% is already linked to another account.', v_initials;
      end if;
      update public.people
         set auth_user_id = r.auth_user_id, email = r.email, full_name = coalesce(r.full_name, full_name)
       where id = p.id;
    else
      insert into public.people (initials, full_name, email, auth_user_id)
      values (v_initials, r.full_name, r.email, r.auth_user_id)
      returning * into p;
      insert into public.user_roles (person_id, role) values (p.id, 'call_taker');
    end if;
  end if;

  update public.account_requests
     set status = case when p_approve then 'approved' else 'denied' end::public.account_request_status,
         initials = coalesce(v_initials, initials),
         decided_by = public.my_person_id(), decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = p_id;

  -- #6: a one-off, at the address they signed up with. Nothing is sent when an account request is denied.
  if p_approve then
    perform public.email_person(p.id, null, 'Call schedule: your account is ready',
      format(E'Your Call Schedule account is ready. You''re %s on the schedule.\n\nSign in with %s and the password you chose.',
        v_initials, r.email), null, public.my_person_id());
  end if;
  return case when p_approve then 'approved' else 'denied' end::public.account_request_status;
end $$;

-- From 20261222000003_take_back_vacation.sql.
create or replace function public.overrule_request(p_id uuid, p_approve boolean, p_note text default null)
returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  me uuid := public.my_person_id();
  my_initials text := (select initials from public.people where id = public.my_person_id());
  who text;
  was_by uuid;
  was_initials text;
  released date[];
  change text;
  new_status public.request_status := case when p_approve then 'approved' else 'denied' end;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if me is null or not (public.has_role('vacation_scheduler') or public.has_role('admin')) then
    raise exception 'You can''t change a decision that''s already made. Ask the chair.';
  end if;
  if me = r.person_id then raise exception 'You can''t overrule a decision on your own request.'; end if;
  select initials into who from public.people where id = r.person_id;
  if r.type = 'vacation' and r.status in ('approved', 'withdrawal_pending') then
    raise exception '%', case when r.status = 'approved' then 'An approved vacation is taken back day by day: open one of its days on the calendar.'
      else who || ' asked to give this vacation back. Release the days, or keep them as they are.' end;
  end if;
  if not public.has_role('vacation_scheduler') and public.person_has_role(r.decided_by, 'vacation_scheduler') then
    raise exception 'The chair made this decision, and the chair''s decision is final.';
  end if;
  if r.status is distinct from (case when p_approve then 'denied' else 'approved' end)::public.request_status then
    raise exception 'This request changed since you opened it. Refresh the page and look again.';
  end if;
  perform 1 from public.people order by id for no key update;
  was_by := r.decided_by;
  select initials into was_initials from public.people where id = was_by;

  if p_approve then
    r.days := public.grant_request(r);  -- refuses days that have passed, and another request on the same days
  else
    released := public.release_request(r);
    if released is null then
      raise exception 'There are no days left to open up. Each one has passed, is on the finished schedule, was swapped, or was already %''s before this request.', who;
    end if;
  end if;

  update public.requests
     set status = new_status, days = r.days, decided_by = me, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = r.id;

  -- #6: tell the requester what changed and who changed it, and the scheduler whose decision it was.
  change := case when p_approve then 'denied it; now it''s approved'
                 else 'approved it; now it''s denied, and these days came off the schedule: ' || public.days_text(released) end;
  perform public.email_person(r.person_id, 'decisions',
    format('Call schedule: %s changed the decision on your %s request', my_initials, public.kind_text(r.type)),
    format('%s changed the decision on your %s request for %s. %s had %s%s.%s',
      my_initials, public.kind_text(r.type), public.days_text(r.days), coalesce(was_initials, 'It'), change,
      case when p_approve then ', so those days are yours' else '' end, public.note_line(my_initials, p_note)), r.id, me);
  if was_by is distinct from r.person_id then
    perform public.email_person(was_by, 'decisions',
      format('Call schedule: %s overruled your decision on %s''s %s request', my_initials, who, public.kind_text(r.type)),
      format('%s changed your decision on %s''s %s request for %s. You had %s.%s',
        my_initials, who, public.kind_text(r.type), public.days_text(r.days), change, public.note_line(my_initials, p_note)), r.id, me);
  end if;
  return new_status;
end $$;

-- From 20261222000003_take_back_vacation.sql.
create or replace function public.take_back_vacation(p_person uuid, p_days date[], p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  my_initials text := (select initials from public.people where id = public.my_person_id());
  who text := (select initials from public.people where id = p_person);
  final boolean := not public.has_role('vacation_scheduler');  -- PD's decisions are final for everyone but PD
  v_days date[] := array(select distinct x from unnest(p_days) x where x is not null order by x);
  v_opens date[];
  v_opens_text text;
  v_bad date[];
  v_ids uuid[] := '{}';   -- the requests that hold the days taken back
  v_from uuid[] := '{}';  -- the requests they came from
  v_approvers jsonb := '{}';
  v_emailed text[] := '{}';
  v_rest boolean;
  r public.requests;
  g record;
  v_id uuid;
begin
  if me is null or not public.is_scheduler() then raise exception 'Only a scheduler can take back a vacation.'; end if;
  if who is null then raise exception 'That person isn''t on the schedule.'; end if;
  if me = p_person then raise exception 'You can''t take back your own vacation. Give the days back instead.'; end if;
  if cardinality(v_days) = 0 then raise exception 'Choose at least one day.'; end if;
  select array_agg(x order by x) into v_bad from unnest(v_days) x where x < public.today_local();
  if v_bad is not null then raise exception '% already passed, so it can''t be taken back. What''s past is past.', public.days_text(v_bad); end if;

  -- Requests first, then people: the order every other action locks them in.
  perform 1 from public.requests where person_id = p_person and type = 'vacation' and status in ('approved', 'withdrawal_pending') order by id for update;
  perform 1 from public.people order by id for no key update;

  select array_agg(x order by x) into v_bad from unnest(v_days) x
   where not exists (select 1 from public.unavailable_days u join public.requests q on q.id = u.request_id
                      where u.person_id = p_person and u.reason = 'vacation' and u.day = x);
  if v_bad is not null then
    raise exception '% isn''t part of an approved vacation of %''s any more. Refresh the page and look again.', public.days_text(v_bad), who;
  end if;
  select array_agg(distinct u.day order by u.day) into v_bad from public.unavailable_days u join public.requests q on q.id = u.request_id
   where u.person_id = p_person and u.reason = 'vacation' and u.day = any (v_days) and q.status = 'withdrawal_pending';
  if v_bad is not null then
    raise exception '% already asked to give back %. Open that request and release the days instead.', who, public.days_text(v_bad);
  end if;
  select array_agg(distinct u.day order by u.day) into v_bad from public.unavailable_days u join public.requests q on q.id = u.request_id
   where final and u.person_id = p_person and u.reason = 'vacation' and u.day = any (v_days) and public.person_has_role(q.put_back_by, 'vacation_scheduler');
  if v_bad is not null then raise exception 'The chair put back %, and the chair''s decision is final.', public.days_text(v_bad); end if;

  v_opens := public.weekends_opened(p_person, v_days);
  for g in
    select u.request_id as id, array_agg(distinct u.day order by u.day) as days from public.unavailable_days u
     where u.person_id = p_person and u.reason = 'vacation' and u.day = any (v_days) group by u.request_id order by min(u.day)
  loop
    select * into r from public.requests where id = g.id;
    -- Days that stay, and days that have passed, keep the request they had.
    v_id := case when r.days <@ g.days then r.id else public.split_request(r, g.days) end;
    delete from public.unavailable_days where request_id = v_id and day = any (g.days);
    update public.requests set status = 'taken_back', taken_back_by = me, taken_back_at = now(),
           taken_back_note = nullif(trim(p_note), ''), put_back_by = null where id = v_id;
    v_ids := v_ids || v_id;
    v_from := v_from || r.id;
    if r.decided_by is not null then
      v_approvers := jsonb_set(v_approvers, array[r.decided_by::text],
        coalesce(v_approvers -> r.decided_by::text, jsonb_build_object('id', v_id, 'days', '[]'::jsonb)));
      v_approvers := jsonb_set(v_approvers, array[r.decided_by::text, 'days'], (v_approvers -> r.decided_by::text -> 'days') || to_jsonb(g.days));
    end if;
  end loop;

  -- Is any of that vacation left? Its other days still to come, or ones with only a weekend between.
  v_rest := exists (select 1 from unnest(public.vacation_days(p_person)) z, unnest(v_days) t where z >= public.today_local() and abs(z - t) <= 3)
    or exists (select 1 from public.requests q, unnest(public.live_days(q)) z
                where q.id = any (v_from) and z >= public.today_local());
  v_opens_text := case when cardinality(v_opens) > 0 then public.days_text(v_opens) end;

  if public.email_person(p_person, 'decisions', format('Call schedule: %s took back days from your vacation', my_initials),
    format('%s took back %s of your approved vacation: %s. %s%s%s', my_initials, public.this_day(v_days), public.days_text(v_days),
      case when v_rest then 'The rest of your vacation stays as it is.' else 'That was all of it.' end,
      coalesce(' You can also be put on call again ' || v_opens_text || ', which the vacation was blocking.', ''),
      public.note_line(my_initials, p_note)), v_ids[1], me) then v_emailed := v_emailed || who; end if;

  -- Whoever approved it hears about it too, and what they can do about it.
  for g in
    select p.id, p.initials, (a.value ->> 'id')::uuid as request,
           array(select x::date from jsonb_array_elements_text(a.value -> 'days') x order by 1) as days,
           public.person_has_role(p.id, 'vacation_scheduler') as is_pd
      from jsonb_each(v_approvers) a join public.people p on p.id = a.key::uuid where p.id <> p_person order by p.initials
  loop
    if public.email_person(g.id, 'decisions', format('Call schedule: %s took back days from %s''s vacation', my_initials, who),
      format('%s took back %s of %s''s vacation, which you approved: %s.%s%s', my_initials, public.this_day(g.days), who, public.days_text(g.days),
        case when g.is_pd then ' You can put it back on the calendar. After that, only you can take it again.'
             when final then ' You can put it back on the calendar.' else '' end,
        public.note_line(my_initials, p_note)), g.request, me) then v_emailed := v_emailed || g.initials; end if;
  end loop;
  return jsonb_build_object('days', v_days, 'opens', v_opens, 'emailed', v_emailed);
end $$;

-- From 20261222000003_take_back_vacation.sql.
create or replace function public.put_back_vacation(p_person uuid, p_days date[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  my_initials text := (select initials from public.people where id = public.my_person_id());
  who text := (select initials from public.people where id = p_person);
  is_pd boolean := public.has_role('vacation_scheduler');
  v_days date[] := array(select distinct x from unnest(p_days) x where x is not null order by x);
  v_blocks date[];
  v_bad date[];
  v_first uuid;
  v_takers jsonb := '{}';
  v_emailed text[] := '{}';
  r public.requests;
  g record;
  v_id uuid;
begin
  if me is null or not public.is_scheduler() then raise exception 'Only a scheduler can put vacation days back.'; end if;
  if who is null then raise exception 'That person isn''t on the schedule.'; end if;
  if me = p_person then raise exception 'You can''t put back your own vacation. Ask for the days again instead.'; end if;
  if cardinality(v_days) = 0 then raise exception 'Choose at least one day.'; end if;
  select array_agg(x order by x) into v_bad from unnest(v_days) x where x < public.today_local();
  if v_bad is not null then raise exception '% already passed, so it can''t be put back. What''s past is past.', public.days_text(v_bad); end if;

  perform 1 from public.requests where person_id = p_person and type = 'vacation' order by id for update;
  perform 1 from public.people order by id for no key update;

  select array_agg(day order by day) into v_bad from public.assignments where person_id = p_person and day = any (v_days);
  if v_bad is not null then raise exception '% is on call % now. That call has to go to someone else before the vacation can be put back.', who, public.days_text(v_bad); end if;
  select array_agg(distinct x order by x) into v_bad from public.requests o, unnest(public.live_days(o)) x
   where o.person_id = p_person and o.status in ('pending', 'approved', 'withdrawal_pending') and x = any (v_days);
  if v_bad is not null then raise exception '% has another request that includes %.', who, public.days_text(v_bad); end if;
  select array_agg(x order by x) into v_bad from unnest(v_days) x where public.taken_back_request(p_person, x) is null;
  if v_bad is not null then raise exception '% wasn''t taken back from %''s vacation, or that changed since. Refresh the page and look again.', public.days_text(v_bad), who; end if;
  select array_agg(x order by x) into v_bad from unnest(v_days) x join public.requests q on q.id = public.taken_back_request(p_person, x)
   where not is_pd and public.person_has_role(q.taken_back_by, 'vacation_scheduler');
  if v_bad is not null then raise exception 'The chair took back %, and the chair''s decision is final.', public.days_text(v_bad); end if;

  v_blocks := array(select x from unnest(public.newly_blocked(p_person, v_days)) x
                     where x >= public.today_local() and not exists (select 1 from public.assignments where day = x and person_id = p_person) order by x);
  for g in
    select public.taken_back_request(p_person, x) as id, array_agg(x order by x) as days from unnest(v_days) x group by 1 order by min(x)
  loop
    select * into r from public.requests where id = g.id;
    v_id := case when r.days <@ g.days then r.id else public.split_request(r, g.days) end;
    update public.requests set status = 'approved', put_back_by = me, taken_back_by = null, taken_back_at = null, taken_back_note = null where id = v_id;
    insert into public.unavailable_days (person_id, day, reason, request_id) select p_person, x, 'vacation', v_id from unnest(g.days) x;
    v_first := coalesce(v_first, v_id);
    if r.taken_back_by is not null then
      v_takers := jsonb_set(v_takers, array[r.taken_back_by::text], coalesce(v_takers -> r.taken_back_by::text, '[]'::jsonb) || to_jsonb(g.days));
    end if;
  end loop;

  if public.email_person(p_person, 'decisions', format('Call schedule: %s put back days of your vacation', my_initials),
    format('%s put back %s of your vacation: %s. You''re off then again.%s', my_initials, public.this_day(v_days), public.days_text(v_days),
      case when cardinality(v_blocks) > 0 then ' You''re also off call again ' || public.days_text(v_blocks) || '.' else '' end),
    v_first, me) then v_emailed := v_emailed || who; end if;
  for g in
    select p.id, p.initials, array(select x::date from jsonb_array_elements_text(t.value) x order by 1) as days
      from jsonb_each(v_takers) t join public.people p on p.id = t.key::uuid where p.id <> p_person order by p.initials
  loop
    if public.email_person(g.id, 'decisions', format('Call schedule: %s put back days you took from %s''s vacation', my_initials, who),
      format('%s put back %s of %s''s vacation, which you had taken back: %s.%s', my_initials, public.this_day(g.days), who, public.days_text(g.days),
        case when is_pd then ' The chair''s decision is final, so only the chair can take it again.' else '' end),
      v_first, me) then v_emailed := v_emailed || g.initials; end if;
  end loop;
  return jsonb_build_object('days', v_days, 'blocks', v_blocks, 'emailed', v_emailed);
end $$;

-- From 20261220000001_build_month.sql.
create or replace function public.save_draft(p_month date, p_days jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id(); m date := date_trunc('month', p_month)::date; bad text;
begin
  if me is null or not public.is_scheduler() then raise exception 'Only a scheduler can build a month.'; end if;
  if jsonb_typeof(p_days) is distinct from 'object' then raise exception 'A draft is a list of days.'; end if;
  select string_agg(k, ', ') into bad from jsonb_object_keys(p_days) k
   where k !~ '^\d{4}-\d{2}-\d{2}$' or not (k::date = any (public.month_days(m)));
  if bad is not null then raise exception '% isn''t part of %.', bad, to_char(m, 'FMMonth YYYY'); end if;
  if p_days = '{}'::jsonb then
    delete from public.month_drafts where person_id = me and month = m;
  else
    insert into public.month_drafts (person_id, month, days) values (me, m, p_days)
    on conflict (person_id, month) do update set days = excluded.days, updated_at = now();
  end if;
end $$;

-- From 20261222000002_post_call_every_day.sql.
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
  if me is null or not public.is_scheduler() then raise exception 'Only a scheduler can save a month.'; end if;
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
