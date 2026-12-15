-- Issue #16: two rules, enforced here so the website can't bypass them.
-- 1. No duplicate requests. A call or no-call request can't include a day you already have an active request for.
--    A vacation request can't repeat days that one of your active vacation requests already covers in full
--    (longer dates that overlap are still fine, so a vacation can be extended).
-- 2. After the deadline, approved call can't be withdrawn. It changes hands through a swap.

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

  insert into public.requests (person_id, type, days, note, approver_role)
  values (me, p_type, v_days, nullif(trim(p_note), ''), v_role)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.withdraw_request(p_id uuid) returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare r public.requests; new_status public.request_status; v_first date;
begin
  select * into r from public.requests where id = p_id for update;
  if not found or r.person_id is distinct from public.my_person_id() then raise exception 'Request not found.'; end if;
  if r.status = 'pending' then new_status := 'withdrawn';
  elsif r.status = 'approved' then
    select min(x) into v_first from unnest(r.days) x;
    if r.type = 'call' and public.today_local() > public.request_deadline(v_first) then
      raise exception 'The deadline for this call was %. Arrange a swap instead.', to_char(public.request_deadline(v_first), 'Mon FMDD');
    end if;
    new_status := 'withdrawal_pending';  -- the scheduler must release the days
  else raise exception 'This request can''t be withdrawn.'; end if;
  update public.requests set status = new_status where id = p_id;
  return new_status;
end $$;
