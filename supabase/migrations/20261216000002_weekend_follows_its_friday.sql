-- Issue #24: a weekend package that crosses into another month stays whole.
--
-- 1. The whole package follows its Friday's deadline, for requesting and for withdrawing. Days are no longer
--    trimmed because their own month has closed, and a request can't cover part of a weekend.
--    A Monday or Thursday requested by itself is an ordinary weekday, so it keeps its own month's deadline.
-- 2. If someone else already holds the Monday before, they keep it and the new person gets the other days.
--    That's settled when the request is made and again when it's approved.
-- 3. Withdrawing a package releases its committed days. Confirmed days stay, because they're on a finished
--    schedule: an April weekend can include a Monday in a March that has already been entered.
--
-- Entering the schedule is unchanged: a waiting request for an early-April weekend still holds up that Monday in March.

-- ---------- Helpers (used by the functions below; nobody using the website can call them) ----------

-- Last day to ask for these days: their Friday's deadline if they're part of a weekend, else the first day's own.
create function public.days_deadline(p_days date[]) returns date
language sql stable security definer set search_path = '' as $$
  select public.request_deadline(coalesce(min(public.block_friday(x)), min(x))) from unnest(p_days) x
$$;

-- The same days, minus the Monday before the weekend if someone else is already on call then.
-- (A Monday holiday is never dropped here: it comes after its Friday, so the Friday 4 days later isn't in the package.)
create function public.without_taken_monday(p_person uuid, p_days date[]) returns date[]
language sql stable security definer set search_path = '' as $$
  select array_agg(x order by x) from unnest(p_days) x
   where not (extract(isodow from x) = 1 and x + 4 = any (p_days)
              and exists (select 1 from public.assignments where day = x and person_id <> p_person))
$$;

revoke execute on function public.days_deadline(date[]), public.without_taken_monday(uuid, date[]) from public, anon, authenticated;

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
    if p_end <> p_start then raise exception 'Ask for one day or one weekend at a time.'; end if;
    v_friday := public.block_friday(p_start);
    v_deadline := public.days_deadline(array[p_start]);
    if public.today_local() > v_deadline then
      raise exception 'Requests for % closed on %. Arrange a swap instead.',
        case when v_friday is null then to_char(p_start, 'FMMonth YYYY') else 'the weekend of ' || to_char(v_friday, 'Dy Mon FMDD') end,
        to_char(v_deadline, 'Mon FMDD');
    end if;
    v_days := public.package_days(p_start, p_type);
    if p_type = 'call' then v_days := public.without_taken_monday(me, v_days); end if;
    v_role := case when public.person_has_role(me, 'call_scheduler') then 'vacation_scheduler' else 'call_scheduler' end;
  end if;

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
  -- everyone, not just the requester, so two weekends approved at the same moment can't both take a day
  perform 1 from public.people order by id for no key update;
  select initials into who from public.people where id = r.person_id;

  if r.status = 'pending' then
    if p_approve then
      if r.type = 'call' then
        r.days := public.without_taken_monday(r.person_id, r.days);  -- it may have been taken while this was waiting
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
      -- release only the days the requester still holds (a day already swapped away stays with its new taker),
      -- and not the confirmed ones: those are on a finished schedule, so they change hands through a swap
      delete from public.assignments where request_id = r.id and person_id = r.person_id and source = 'committed';
      delete from public.unavailable_days where request_id = r.id;
      new_status := 'withdrawn';
    else
      new_status := 'approved';
    end if;
  else
    raise exception 'This request has already been decided.';
  end if;

  update public.requests
     set status = new_status, days = r.days, decided_by = me, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = r.id;
  return new_status;
end $$;

-- ---------- Taking a request back ----------
create or replace function public.withdraw_request(p_id uuid) returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare r public.requests; new_status public.request_status; v_deadline date;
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
  update public.requests set status = new_status where id = p_id;
  return new_status;
end $$;
