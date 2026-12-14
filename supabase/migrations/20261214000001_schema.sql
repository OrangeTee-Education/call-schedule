-- Call Schedule: core schema, access rules and workflow functions.
-- All writes by ordinary users go through the SECURITY DEFINER functions below;
-- tables are readable by any signed-in user (full transparency) and writable directly only by admins.

create extension if not exists pgcrypto;

-- ---------- Types ----------
create type public.app_role as enum ('call_taker', 'call_scheduler', 'vacation_scheduler', 'admin');
create type public.request_type as enum ('call', 'no_call', 'vacation');
create type public.request_status as enum ('pending', 'approved', 'denied', 'withdrawn', 'withdrawal_pending');
create type public.holiday_rule as enum ('monday', 'friday', 'thanksgiving', 'thursday_only', 'other');
create type public.assignment_source as enum ('confirmed', 'committed');
create type public.unavailable_reason as enum ('vacation', 'no_call', 'blackout');
create type public.swap_status as enum ('proposed', 'confirmed', 'declined', 'cancelled');

-- ---------- Tables ----------
create table public.people (
  id uuid primary key default gen_random_uuid(),
  initials text not null unique check (initials ~ '^[A-Z]{2,3}$'),
  full_name text,
  email text unique,
  auth_user_id uuid unique references auth.users (id) on delete set null,
  active_from date,
  active_to date,
  notify jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table public.user_roles (
  person_id uuid not null references public.people (id) on delete cascade,
  role public.app_role not null,
  primary key (person_id, role)
);

create table public.holidays (
  observed_date date primary key,
  actual_date date not null,
  name text not null,
  rule public.holiday_rule not null
);

create table public.settings (
  year int primary key,
  weekend_target jsonb not null default '{"blocks": 52, "high": 9, "low": 8}'::jsonb,
  request_deadline_day int not null default 15 check (request_deadline_day between 1 and 28),
  timezone text not null default 'America/Chicago'
);

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people (id),
  type public.request_type not null,
  days date[] not null check (cardinality(days) > 0),
  note text,
  status public.request_status not null default 'pending',
  approver_role public.app_role not null,
  created_at timestamptz not null default now(),
  decided_by uuid references public.people (id),
  decided_at timestamptz,
  decision_note text
);
create index requests_status_idx on public.requests (status);
create index requests_person_idx on public.requests (person_id);

create table public.swaps (
  id uuid primary key default gen_random_uuid(),
  from_person uuid not null references public.people (id),
  to_person uuid not null references public.people (id),
  give_days date[] not null check (cardinality(give_days) > 0),  -- from_person's days that to_person takes
  take_days date[] not null default '{}',                        -- to_person's days that from_person takes back
  note text,
  status public.swap_status not null default 'proposed',
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  check (from_person <> to_person)
);

create table public.assignments (
  day date primary key,
  person_id uuid not null references public.people (id),
  source public.assignment_source not null,
  request_id uuid references public.requests (id) on delete set null,
  swap_id uuid references public.swaps (id) on delete set null,
  updated_at timestamptz not null default now()
);
create index assignments_person_idx on public.assignments (person_id);

create table public.unavailable_days (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.people (id) on delete cascade,
  day date not null,
  reason public.unavailable_reason not null,
  request_id uuid references public.requests (id) on delete cascade
);
create index unavailable_day_idx on public.unavailable_days (day);

create table public.audit_log (
  id bigint generated always as identity primary key,
  table_name text not null,
  row_key text,
  action text not null,
  old_row jsonb,
  new_row jsonb,
  actor uuid default auth.uid(),
  at timestamptz not null default now()
);

-- ---------- Helpers ----------
create function public.my_person_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.people where auth_user_id = auth.uid()
$$;

create function public.has_role(r public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_roles ur
    join public.people p on p.id = ur.person_id
    where p.auth_user_id = auth.uid() and ur.role = r
  )
$$;

create function public.person_has_role(p uuid, r public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where person_id = p and role = r)
$$;

create function public.holiday_rule_on(d date) returns public.holiday_rule
language sql stable security definer set search_path = '' as $$
  select rule from public.holidays where observed_date = d
$$;

create function public.today_local() returns date
language sql stable security definer set search_path = '' as $$
  select (now() at time zone coalesce(
    (select timezone from public.settings order by year desc limit 1), 'America/Chicago'))::date
$$;

-- Friday that starts the weekend block a day belongs to, or null for a plain weekday.
-- A Monday holiday belongs to the block before it; Thanksgiving Thursday to the block after it.
create function public.block_friday(d date) returns date
language plpgsql stable security definer set search_path = '' as $$
declare dow int := extract(isodow from d);
begin
  if dow in (5, 6, 7) then return d - (dow - 5); end if;
  if dow = 1 and public.holiday_rule_on(d) = 'monday' then return d - 3; end if;
  if dow = 4 and public.holiday_rule_on(d) = 'thanksgiving' then return d + 1; end if;
  return null;
end $$;

-- Days a request on day d covers.
-- call: the full package (Mon before + Fri–Sun + Thu after, with the holiday variations);
-- no_call: the block itself (Fri–Sun, plus a Monday holiday or Thanksgiving Thursday).
create function public.package_days(d date, kind public.request_type) returns date[]
language plpgsql stable security definer set search_path = '' as $$
declare
  f date := public.block_friday(d);
  result date[];
begin
  if f is null then return array[d]; end if;
  result := array[f, f + 1, f + 2];
  if public.holiday_rule_on(f + 3) = 'monday' then result := result || (f + 3); end if;
  if public.holiday_rule_on(f - 1) = 'thanksgiving' then result := result || (f - 1); end if;
  if kind = 'call' then
    if public.holiday_rule_on(f - 1) = 'thanksgiving' then
      result := result || (f - 4) || (f + 6);              -- Mon before Thanksgiving, next Thu
    elsif public.holiday_rule_on(f + 3) = 'monday' then
      result := result || (f + 6);                         -- no Monday before on a holiday weekend
    else
      if public.holiday_rule_on(f - 4) is distinct from 'monday' then result := result || (f - 4); end if;
      if public.holiday_rule_on(f + 6) is null then result := result || (f + 6); end if;
    end if;
  end if;
  return (select array_agg(x order by x) from (select distinct unnest(result) x) s);
end $$;

-- Last day to request days in the month of d.
create function public.request_deadline(d date) returns date
language sql stable security definer set search_path = '' as $$
  select (date_trunc('month', d) - interval '1 month')::date
         + (coalesce((select request_deadline_day from public.settings
                      where year = extract(year from d)::int), 15) - 1)
$$;

-- ---------- Requests ----------
create function public.submit_request(p_type public.request_type, p_start date, p_end date default null, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  v_days date[];
  v_role public.app_role;
  v_id uuid;
  v_today date := public.today_local();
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

  insert into public.requests (person_id, type, days, note, approver_role)
  values (me, p_type, v_days, nullif(trim(p_note), ''), v_role)
  returning id into v_id;
  return v_id;
end $$;

create function public.can_decide(r public.requests) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null then return false; end if;
  if public.has_role('admin') then return true; end if;
  if me = r.person_id then return false; end if;
  if public.has_role(r.approver_role) then return true; end if;
  -- PD (vacation scheduler) is the final approver and can decide call requests too
  if r.type in ('call', 'no_call') and public.has_role('vacation_scheduler') then return true; end if;
  return false;
end $$;

create function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  me uuid := public.my_person_id();
  d date;
  m date;
  other text;
  new_status public.request_status;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if not public.can_decide(r) then raise exception 'You can''t decide this request.'; end if;

  if r.status = 'pending' then
    if p_approve then
      if r.type = 'call' then
        foreach d in array r.days loop
          select p.initials into other from public.assignments a join public.people p on p.id = a.person_id
            where a.day = d and a.person_id <> r.person_id;
          if other is not null then raise exception '% is already held by %.', to_char(d, 'Dy Mon FMDD'), other; end if;
          if exists (select 1 from public.unavailable_days where person_id = r.person_id and day = d) then
            raise exception 'The requester is off on %.', to_char(d, 'Dy Mon FMDD');
          end if;
          insert into public.assignments (day, person_id, source, request_id)
          values (d, r.person_id, 'committed', r.id)
          on conflict (day) do update set request_id = excluded.request_id, updated_at = now();
        end loop;
      else
        if exists (select 1 from public.assignments where person_id = r.person_id and day = any (r.days)) then
          raise exception 'The requester is on call on one of these days. Change that first.';
        end if;
        foreach d in array r.days loop
          insert into public.unavailable_days (person_id, day, reason, request_id)
          values (r.person_id, d, case when r.type = 'vacation' then 'vacation' else 'no_call' end::public.unavailable_reason, r.id);
        end loop;
        if r.type = 'vacation' then
          -- weekend blackout around every full Mon–Fri week off (covers multi-week vacations too)
          foreach m in array r.days loop
            if extract(isodow from m) = 1 and array[m + 1, m + 2, m + 3, m + 4] <@ r.days then
              insert into public.unavailable_days (person_id, day, reason, request_id)
              select r.person_id, x, 'blackout', r.id
              from unnest(array[m - 3, m - 2, m - 1, m + 5, m + 6]) x
              where not (x = any (r.days))
                and not exists (select 1 from public.unavailable_days u
                                where u.person_id = r.person_id and u.day = x and u.reason = 'blackout' and u.request_id = r.id);
            end if;
          end loop;
        end if;
      end if;
      new_status := 'approved';
    else
      new_status := 'denied';
    end if;
  elsif r.status = 'withdrawal_pending' then
    if p_approve then
      delete from public.assignments where request_id = r.id;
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

create function public.withdraw_request(p_id uuid) returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare r public.requests; new_status public.request_status;
begin
  select * into r from public.requests where id = p_id for update;
  if not found or r.person_id is distinct from public.my_person_id() then raise exception 'Request not found.'; end if;
  if r.status = 'pending' then new_status := 'withdrawn';
  elsif r.status = 'approved' then new_status := 'withdrawal_pending';  -- the scheduler must release the days
  else raise exception 'This request can''t be withdrawn.'; end if;
  update public.requests set status = new_status where id = p_id;
  return new_status;
end $$;

-- ---------- Swaps ----------
create function public.propose_swap(p_to uuid, p_give date[], p_take date[] default '{}', p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id(); v_id uuid;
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
  insert into public.swaps (from_person, to_person, give_days, take_days, note)
  values (me, p_to, p_give, coalesce(p_take, '{}'), nullif(trim(p_note), ''))
  returning id into v_id;
  return v_id;
end $$;

create function public.respond_swap(p_id uuid, p_accept boolean) returns public.swap_status
language plpgsql security definer set search_path = '' as $$
declare s public.swaps;
begin
  select * into s from public.swaps where id = p_id for update;
  if not found or s.to_person is distinct from public.my_person_id() then raise exception 'Swap not found.'; end if;
  if s.status <> 'proposed' then raise exception 'This swap is no longer open.'; end if;
  if not p_accept then
    update public.swaps set status = 'declined', responded_at = now() where id = p_id;
    return 'declined';
  end if;
  if (select count(*) from public.assignments where day = any (s.give_days) and person_id = s.from_person) <> cardinality(s.give_days)
     or (select count(*) from public.assignments where day = any (s.take_days) and person_id = s.to_person) <> cardinality(s.take_days) then
    raise exception 'The schedule changed since this swap was proposed.';
  end if;
  update public.assignments set person_id = s.to_person, swap_id = s.id, updated_at = now() where day = any (s.give_days);
  update public.assignments set person_id = s.from_person, swap_id = s.id, updated_at = now() where day = any (s.take_days);
  update public.swaps set status = 'confirmed', responded_at = now() where id = p_id;
  return 'confirmed';
end $$;

create function public.cancel_swap(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.swaps set status = 'cancelled', responded_at = now()
   where id = p_id and from_person = public.my_person_id() and status = 'proposed';
  if not found then raise exception 'Swap not found or no longer open.'; end if;
end $$;

-- ---------- Confirmed schedule import (admin or call scheduler) ----------
-- p_rows: [{"day": "2027-01-01", "initials": "JG"}, ...]
create function public.import_confirmed(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  row jsonb; d date; p uuid; prev record; n int := 0; mismatches jsonb := '[]'::jsonb;
begin
  if not (public.has_role('admin') or public.has_role('call_scheduler')) then
    raise exception 'Only the call scheduler or an admin can enter the confirmed schedule.';
  end if;
  for row in select * from jsonb_array_elements(p_rows) loop
    d := (row->>'day')::date;
    select id into p from public.people where initials = upper(row->>'initials');
    if p is null then raise exception 'Unknown initials "%" on %.', row->>'initials', d; end if;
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

-- ---------- Personal settings ----------
create function public.update_my_notifications(p_notify jsonb) returns void
language sql security definer set search_path = '' as $$
  update public.people set notify = coalesce(p_notify, '{}'::jsonb) where id = public.my_person_id();
$$;

-- Keep-alive target for the scheduled GitHub Action (anonymous, touches the database, reveals nothing).
create function public.ping() returns text
language sql stable security definer set search_path = '' as $$
  select 'ok' || (select count(*) * 0 from public.settings)::text
$$;

-- ---------- Linking sign-in accounts to people by email ----------
create function public.link_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.people set auth_user_id = new.id
   where lower(email) = lower(new.email) and auth_user_id is null;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.link_auth_user();

create function public.link_person_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.email is not null and new.auth_user_id is null then
    select id into new.auth_user_id from auth.users where lower(email) = lower(new.email);
  end if;
  return new;
end $$;
create trigger people_link_email before insert or update of email on public.people
  for each row execute function public.link_person_email();

-- ---------- Audit ----------
create function public.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  k := coalesce(to_jsonb(coalesce(new, old))->>'id', to_jsonb(coalesce(new, old))->>'day',
                to_jsonb(coalesce(new, old))->>'person_id');
  insert into public.audit_log (table_name, row_key, action, old_row, new_row)
  values (tg_table_name, k, tg_op,
          case when tg_op <> 'INSERT' then to_jsonb(old) end,
          case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;
create trigger audit after insert or update or delete on public.requests for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.assignments for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.unavailable_days for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.swaps for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.people for each row execute function public.audit_row();
create trigger audit after insert or update or delete on public.user_roles for each row execute function public.audit_row();

-- ---------- Counts ----------
-- One row per assigned day with its credits.
--  weekday: a non-holiday Mon–Thu; holiday: an observed federal holiday;
--  weekend_credit: 1/3 for each day of a Fri–Sun block that lies wholly in one year
--  (so a block split by a swap credits each person the share they worked).
create view public.day_credits with (security_invoker = true) as
select
  a.day,
  a.person_id,
  a.source,
  extract(year from a.day)::int as yr,
  extract(dow from a.day)::int as dow,
  (h.observed_date is not null) as is_holiday,
  (extract(isodow from a.day) between 1 and 4 and h.observed_date is null) as is_weekday,
  case
    when extract(isodow from a.day) >= 5
     and extract(year from a.day - (extract(isodow from a.day)::int - 5))
       = extract(year from a.day - (extract(isodow from a.day)::int - 5) + 2)
    then 1.0 / 3 else 0
  end::numeric as weekend_credit
from public.assignments a
left join public.holidays h on h.observed_date = a.day;

-- actual = confirmed days only; anticipated = confirmed + approved commitments.
create view public.counts with (security_invoker = true) as
select
  y.yr as year,
  s.scope,
  p.id as person_id,
  p.initials,
  count(dc.day) filter (where dc.dow = 0) as sun,
  count(dc.day) filter (where dc.dow = 1) as mon,
  count(dc.day) filter (where dc.dow = 2) as tue,
  count(dc.day) filter (where dc.dow = 3) as wed,
  count(dc.day) filter (where dc.dow = 4) as thu,
  count(dc.day) filter (where dc.dow = 5) as fri,
  count(dc.day) filter (where dc.dow = 6) as sat,
  count(dc.day) filter (where dc.is_weekday) as weekdays,
  round(coalesce(sum(dc.weekend_credit), 0), 2) as weekend_blocks,
  count(dc.day) filter (where dc.is_holiday) as holidays,
  count(dc.day) as total
from public.people p
cross join (values ('actual'), ('anticipated')) s (scope)
cross join (select generate_series(2027, 2035) as yr) y
left join public.day_credits dc
  on dc.person_id = p.id and dc.yr = y.yr and (s.scope = 'anticipated' or dc.source = 'confirmed')
group by y.yr, s.scope, p.id, p.initials;

-- ---------- Row-level security ----------
alter table public.people enable row level security;
alter table public.user_roles enable row level security;
alter table public.holidays enable row level security;
alter table public.settings enable row level security;
alter table public.requests enable row level security;
alter table public.swaps enable row level security;
alter table public.assignments enable row level security;
alter table public.unavailable_days enable row level security;
alter table public.audit_log enable row level security;

do $$
declare t text;
begin
  foreach t in array array['people','user_roles','holidays','settings','requests','swaps','assignments','unavailable_days','audit_log'] loop
    execute format('create policy "signed-in users read" on public.%I for select to authenticated using (true)', t);
  end loop;
  foreach t in array array['people','user_roles','holidays','settings','assignments','unavailable_days'] loop
    execute format('create policy "admins write" on public.%I for all to authenticated using (public.has_role(''admin'')) with check (public.has_role(''admin''))', t);
  end loop;
end $$;

-- ---------- Grants ----------
revoke all on all tables in schema public from anon;
revoke select on public.day_credits, public.counts from anon;
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
grant execute on function public.ping() to anon;
-- trigger-only functions are never called directly
revoke execute on function public.link_auth_user(), public.link_person_email(), public.audit_row() from authenticated;
