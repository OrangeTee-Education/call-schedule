-- #54 A scheduler can take back an approved vacation, and the person is told (plan agreed with Matt, Dec 22, 2026).
--
-- 1. Any scheduler (PC, PD or MW) can take back some or all days still to come of anyone's approved vacation but their own.
--    This replaces "only the person who has it can give it up" (#42). It puts nobody on call: they're only free again.
-- 2. PD's decisions are final. PC and MW can take back a day PD approved, and PD is emailed. Once PD puts a day back, only
--    PD can take it again; when PD takes one back, only PD can put it back.
-- 3. A day taken back can be put back by any scheduler who could take it back, unless it has passed or the person is on
--    call or has another request then.
-- 4. The person is emailed once, whichever requests the days came from, and so is whoever approved them.
--
-- Days taken back become a request of their own (split_request, #40) with the status taken_back. It keeps who approved
-- it, and says who took it back, so both can be read later. The weekends next to it follow by themselves (#40).

-- ---------- What a request can say now ----------
alter type public.request_status add value 'taken_back';

alter table public.requests
  add column taken_back_by uuid references public.people (id),
  add column taken_back_at timestamptz,
  add column taken_back_note text,
  add column put_back_by uuid references public.people (id);  -- who last put these days back

-- As before (#40), and the new columns come along.
create or replace function public.split_request(r public.requests, p_days date[]) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.requests (person_id, type, days, note, status, approver_role, decided_by, decided_at,
                               taken_back_by, taken_back_at, taken_back_note, put_back_by)
  values (r.person_id, r.type, array(select x from unnest(p_days) x order by x), r.note, r.status, r.approver_role, r.decided_by, r.decided_at,
          r.taken_back_by, r.taken_back_at, r.taken_back_note, r.put_back_by)
  returning id into v_id;
  update public.requests set days = array(select x from unnest(r.days) x where not (x = any (p_days)) order by x) where id = r.id;
  update public.unavailable_days set request_id = v_id where request_id = r.id and day = any (p_days);
  return v_id;
end $$;

-- "this day" or "these days"
create function public.this_day(p_days date[]) returns text
language sql immutable set search_path = '' as $$ select case when cardinality(p_days) = 1 then 'this day' else 'these days' end $$;

-- ---------- Taking days back ----------
-- Returns { days, opens, emailed }: the days taken back, the weekend days that opened, and the initials of who was emailed.
create function public.take_back_vacation(p_person uuid, p_days date[], p_note text default null) returns jsonb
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
  if v_bad is not null then raise exception 'PD put back %, and PD''s decisions are final.', public.days_text(v_bad); end if;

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

-- ---------- Putting days back ----------
-- The taken-back request a day belongs to now, or null: the latest one, unless the person asked for that day again since.
create function public.taken_back_request(p_person uuid, p_day date) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  return (select q.id from public.requests q
           where q.person_id = p_person and q.type = 'vacation' and q.status = 'taken_back' and p_day = any (q.days)
             and not exists (select 1 from public.requests o where o.person_id = p_person and o.type = 'vacation' and o.id <> q.id
                                and p_day = any (o.days) and o.created_at > q.taken_back_at)
           order by q.taken_back_at desc limit 1);
end $$;

-- Returns { days, blocks, emailed }: the days put back, the weekend days blocked again, and who was emailed.
create function public.put_back_vacation(p_person uuid, p_days date[]) returns jsonb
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
  if v_bad is not null then raise exception 'PD took back %, and PD''s decisions are final.', public.days_text(v_bad); end if;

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
        case when is_pd then ' PD''s decisions are final, so only PD can take it again.' else '' end),
      v_first, me) then v_emailed := v_emailed || g.initials; end if;
  end loop;
  return jsonb_build_object('days', v_days, 'blocks', v_blocks, 'emailed', v_emailed);
end $$;

-- ---------- Overruling: an approved vacation is taken back day by day instead ----------
-- Unchanged, except for what it says about an approved vacation.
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
    raise exception 'Only PD or an admin can overrule a decision.';
  end if;
  if me = r.person_id then raise exception 'You can''t overrule a decision on your own request.'; end if;
  select initials into who from public.people where id = r.person_id;
  if r.type = 'vacation' and r.status in ('approved', 'withdrawal_pending') then
    raise exception '%', case when r.status = 'approved' then 'An approved vacation is taken back day by day: open one of its days on the calendar.'
      else who || ' asked to give this vacation back. Release the days, or keep them as they are.' end;
  end if;
  if not public.has_role('vacation_scheduler') and public.person_has_role(r.decided_by, 'vacation_scheduler') then
    raise exception 'PD made this decision, and PD''s decisions are final.';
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

-- ---------- Access ----------
revoke execute on function public.this_day(date[]), public.taken_back_request(uuid, date) from public, anon, authenticated;
revoke execute on function public.take_back_vacation(uuid, date[], text), public.put_back_vacation(uuid, date[]) from public, anon;
grant execute on function public.take_back_vacation(uuid, date[], text), public.put_back_vacation(uuid, date[]) to authenticated;
