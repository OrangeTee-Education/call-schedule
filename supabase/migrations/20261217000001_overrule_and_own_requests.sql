-- Issues #23 and #28: nobody signs off their own requests, and PD and MW can overrule a decision.
--
-- 1. Nobody decides their own request, admins included (#28).
-- 2. PD (vacation scheduler) can overrule any decision on someone else's request, and PD's decisions are final.
--    An admin (MW) can overrule anyone's decision except PD's. PC and call takers can't overrule (#23).
--    An approved vacation can't be overruled at all: only the person who has it can give it up.
-- 3. Reversing an approval opens the days that came from that request and are still to come. Days on a finished
--    schedule, days swapped to someone else, days that have passed and days the person already had stay put.
--    Reversing a denial runs the same checks as any approval.
-- 4. Overruling is its own function, so pressing Approve or Deny on an out-of-date page can't overrule by accident.
-- 5. Approving a call request no longer claims days the person already had. Before this, withdrawing the request
--    also took those days away (say, a Monday they had taken in a swap).
--
-- Every change is logged by the audit triggers already on these tables.

-- ---------- Who decides ----------
create or replace function public.can_decide(r public.requests) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null or me = r.person_id then return false; end if;  -- comes first, so it holds for admins too
  if public.has_role('admin') or public.has_role(r.approver_role) then return true; end if;
  -- PD (vacation scheduler) is the final approver and can decide call requests too
  return r.type in ('call', 'no_call') and public.has_role('vacation_scheduler');
end $$;

-- ---------- Helpers (used by the functions below; nobody using the website can call them) ----------

-- Puts an approved request on the schedule, or says why it can't be. Returns the days it ended up covering.
-- Lock every row in people before calling this, so two approvals at the same moment can't both take a day.
create function public.grant_request(r public.requests) returns date[]
language plpgsql security definer set search_path = '' as $$
declare
  who text := (select initials from public.people where id = r.person_id);
  held text;
  blocked date[] := '{}';
  clash date[];
begin
  if r.type = 'call' then
    r.days := public.without_taken_monday(r.person_id, r.days);  -- it may have been taken while this was waiting
    select string_agg(to_char(a.day, 'Dy Mon FMDD') || ' is already held by ' || p.initials, '; ' order by a.day) into held
      from public.assignments a join public.people p on p.id = a.person_id
     where a.day = any (r.days) and a.person_id <> r.person_id;
    if held is not null then raise exception '%.', held; end if;
    if public.days_off_text(r.person_id, r.days) is not null then
      raise exception '% is %.', who, public.days_off_text(r.person_id, r.days);
    end if;
    -- A day they already have stays as it is, not marked as this request's, so taking the request back leaves it alone.
    insert into public.assignments (day, person_id, source, request_id)
    select x, r.person_id, 'committed', r.id from unnest(r.days) x order by x
    on conflict (day) do nothing;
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
  return r.days;
end $$;

-- Takes an approved request back off the schedule. Returns the days that opened up, or null if there were none.
-- Only the request's own days, still to come. Call days also have to be with the requester (not swapped away)
-- and not confirmed: those are on a finished schedule, so they change hands through a swap.
create function public.release_request(r public.requests) returns date[]
language plpgsql security definer set search_path = '' as $$
declare released date[];
begin
  if r.type = 'call' then
    with gone as (
      delete from public.assignments
       where request_id = r.id and person_id = r.person_id and source = 'committed' and day >= public.today_local()
      returning day)
    select array_agg(day order by day) into released from gone;
  else
    with gone as (
      delete from public.unavailable_days where request_id = r.id and day >= public.today_local() returning day)
    select array_agg(distinct day order by day) into released from gone;
  end if;
  return released;
end $$;

revoke execute on function public.grant_request(public.requests), public.release_request(public.requests)
  from public, anon, authenticated;

-- ---------- Deciding a waiting request ----------
create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  new_status public.request_status;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if not public.can_decide(r) then raise exception 'You can''t decide this request.'; end if;
  -- everyone, not just the requester, so two weekends approved at the same moment can't both take a day
  perform 1 from public.people order by id for no key update;

  if r.status = 'pending' then
    if p_approve then r.days := public.grant_request(r); end if;
    new_status := case when p_approve then 'approved' else 'denied' end;
  elsif r.status = 'withdrawal_pending' then
    if p_approve then perform public.release_request(r); end if;
    new_status := case when p_approve then 'withdrawn' else 'approved' end;
  else
    raise exception 'This request has already been decided.';
  end if;

  update public.requests
     set status = new_status, days = r.days, decided_by = public.my_person_id(), decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = r.id;
  return new_status;
end $$;

-- ---------- Overruling a decision that's already made ----------
-- p_approve says what the decision should become: true approves a denied request, false takes back an approval.
create function public.overrule_request(p_id uuid, p_approve boolean, p_note text default null)
returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  me uuid := public.my_person_id();
  who text;
  clash date[];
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
    select array_agg(x) into clash from unnest(r.days) x where x < public.today_local();
    if clash is not null then raise exception '% already passed, so this can''t be approved now.', public.days_text(clash); end if;
    -- They may have asked again since. The same rule as making a request: one per person per day, and a vacation can
    -- overlap another as long as it adds days.
    select array_agg(distinct x) into clash
      from public.requests o, unnest(o.days) x
     where o.person_id = r.person_id and o.id <> r.id and o.status in ('pending', 'approved', 'withdrawal_pending')
       and x = any (case when r.type = 'call' then public.without_taken_monday(r.person_id, r.days) else r.days end)
       and (r.type <> 'vacation' or (o.type = 'vacation' and r.days <@ o.days));
    if clash is not null then
      raise exception '% has another request that includes %, so this one can''t be approved too.', who, public.days_text(clash);
    end if;
    r.days := public.grant_request(r);
  elsif public.release_request(r) is null then
    raise exception 'There are no days left to open up. Each one has passed, is on the finished schedule, was swapped, or was already %''s before this request.', who;
  end if;

  update public.requests
     set status = new_status, days = r.days, decided_by = me, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = r.id;
  return new_status;
end $$;

revoke execute on function public.overrule_request(uuid, boolean, text) from public, anon;
grant execute on function public.overrule_request(uuid, boolean, text) to authenticated;
