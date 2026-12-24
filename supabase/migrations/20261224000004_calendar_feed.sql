-- #10 Calendar feed for phones (plan agreed with Matt, Dec 24, 2026).
--
-- 1. Each person can have one private link. A calendar app that has it shows that person's own days, without a sign-in.
--    The link's secret is made only when they ask for one, and it stops working once they reset it.
-- 2. calendar_days gives the `calendar` Edge Function the days behind a link: a date and a kind, and nothing else.
-- 3. The link stops by itself the day after someone's last day (people.active_to), and goes when the person is removed.
--
-- Works with the website as it was before this change, so it can go live any time before the site is published.

-- ---------- The links ----------
-- Closed: no website role can read it, and neither can the Edge Function. Everything goes through the functions below.
-- NEVER give it the audit trigger. audit_log keeps whole rows, so everyone's secret would be in the log.
create table public.calendar_links (
  person_id uuid primary key references public.people (id) on delete cascade,
  -- 64 random characters, made the way send_email_secret is
  secret text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  made_at timestamptz not null default now()
);
alter table public.calendar_links enable row level security;
revoke all on public.calendar_links from anon, authenticated, service_role;

-- ---------- Your own link, in Settings ----------
-- Your link's secret, or null if you never asked for one. p_make makes it, if there isn't one yet.
create function public.my_calendar_link(p_make boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id(); v_last date;
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;
  if p_make then
    select active_to into v_last from public.people where id = me;
    if v_last < public.today_local() then
      raise exception 'Your last day on the schedule was %, so there''s no calendar link to make.', to_char(v_last, 'Dy Mon FMDD');
    end if;
    insert into public.calendar_links (person_id) values (me) on conflict (person_id) do nothing;
  end if;
  return (select secret from public.calendar_links where person_id = me);
end $$;

-- A new secret in place of the old one, which is no longer anybody's from then on.
create function public.reset_calendar_link() returns text
language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  update public.calendar_links set secret = default, made_at = now()
   where person_id = public.my_person_id() returning secret into v_secret;
  if v_secret is null then raise exception 'You don''t have a calendar link to reset.'; end if;
  return v_secret;
end $$;

-- ---------- The days behind a link ----------
-- [{ day, kind }], from today on: 'call', 'vacation', 'asked_call' or 'asked_vacation'. No names, notes or anything else.
-- For a link that's wrong, was reset, or whose person has left: one entry, today, 'off'. So an empty list can only mean
-- a link that works, with nothing coming up.
-- Call and vacation someone asked to give back are still theirs until it's released, so they're still in here. A waiting
-- request is on all its days, like its red tag on the calendar.
create function public.calendar_days(p_secret text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with
    today as (select public.today_local() as d),
    who as (select l.person_id as id from public.calendar_links l join public.people p on p.id = l.person_id, today
             where l.secret = p_secret and coalesce(p.active_to, today.d) >= today.d),
    entries as (
      select a.day, 'call' as kind from public.assignments a join who on who.id = a.person_id
      union
      select u.day, 'vacation' from public.unavailable_days u join who on who.id = u.person_id where u.reason = 'vacation'
      union
      select x, 'asked_' || r.type from public.requests r join who on who.id = r.person_id, unnest(r.days) x
       where r.status = 'pending' and r.type in ('call', 'vacation')
      union
      select today.d, 'off' from today where not exists (select 1 from who))
  select coalesce(jsonb_agg(jsonb_build_object('day', e.day, 'kind', e.kind) order by e.day, e.kind), '[]')
    from entries e, today where e.day >= today.d
$$;

-- ---------- Access ----------
revoke execute on function public.my_calendar_link(boolean), public.reset_calendar_link(), public.calendar_days(text)
  from public, anon, authenticated, service_role;
grant execute on function public.my_calendar_link(boolean), public.reset_calendar_link() to authenticated;
grant execute on function public.calendar_days(text) to service_role; -- only the Edge Function
