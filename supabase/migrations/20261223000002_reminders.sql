-- #7 Reminder emails on the 10th and the 15th (plan agreed with Matt, Dec 23, 2026).
--
-- Two emails a month, for the month whose requests are about to close (say February, in January):
--   the reminder    five days before the deadline (the 10th)   every call taker: the deadline, and what they have so far
--   the round-up    on the deadline (the 15th)                 the schedulers: everything still waiting, or an all clear
-- Both go out at 7 AM in the schedule's time zone, weekends and holidays included.
--
-- 1. A job runs every hour (pg_cron) and calls send_reminders(), which sends whatever is due and hasn't gone out. The
--    job's clock is UTC; going by today_local() and local_hour() keeps it at 7 AM when daylight saving changes.
-- 2. reminders_sent keeps who got which month's email, so running twice sends nothing twice.
-- 3. A missed run catches up as soon as the job is back: the reminder until requests close, the round-up for five days.
-- 4. Every email goes through email_person, so Settings (reminder_10th, roundup_15th) and the safety switch still decide.
-- 5. To try one on any day, in the SQL editor:  select public.test_reminder('10th');  or '15th'. It emails MW only, and
--    doesn't count as the real one.
-- To stop them altogether:  select cron.unschedule('reminders');

create extension if not exists pg_cron with schema pg_catalog;

-- ---------- Who has had which month's email ----------
create table public.reminders_sent (
  kind text not null check (kind in ('reminder_10th', 'roundup_15th')),  -- the Settings key
  month date not null,                                                   -- the first of the month it was about
  person_id uuid not null references public.people (id) on delete cascade,
  at timestamptz not null default now(),
  emailed boolean not null default false,  -- false: they switched it off, have no address, or it's in email_problems
  primary key (kind, month, person_id)
);
alter table public.reminders_sent enable row level security;
revoke all on public.reminders_sent from anon, authenticated;

-- ---------- email_person can link to a month ----------
-- As before (#6), plus p_link: '#month=2027-02' opens the calendar on that month. p_request comes first if both are given.
drop function public.email_person(uuid, text, text, text, uuid, uuid);
create function public.email_person(p_to uuid, p_kind text, p_subject text, p_text text,
                                    p_request uuid default null, p_from uuid default null, p_link text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  rcpt public.people;
  sender public.people;
  safety text := (select send_all_to from public.email_safety);
  addr text;
  subj text := p_subject;
  extras jsonb := '{}'::jsonb;
begin
  if p_to is null or p_to is not distinct from public.my_person_id() then return false; end if;  -- not about your own action
  select * into rcpt from public.people where id = p_to;
  if rcpt.email is null then return false; end if;
  if p_kind is not null and coalesce(rcpt.notify ->> p_kind, 'true') = 'false' then return false; end if;

  addr := rcpt.email;
  if safety is not null then
    select email into addr from public.people where initials = safety;
    if addr is null then raise exception 'The safety switch sends every email to %, who has no email address.', safety; end if;
    subj := format('[for %s] %s', rcpt.initials, p_subject);
  end if;

  if p_from is not null then
    select * into sender from public.people where id = p_from;
    extras := extras || jsonb_build_object('contact', sender.initials);
    -- No reply-to while the safety switch is on, so a stray reply can't reach a colleague.
    if safety is null and sender.email is not null and coalesce(sender.notify ->> 'replies', 'true') <> 'false' then
      extras := extras || jsonb_build_object('reply_to', sender.email);
    end if;
  end if;
  if p_request is not null then extras := extras || jsonb_build_object('link', '#request=' || p_request);
  elsif p_link is not null then extras := extras || jsonb_build_object('link', p_link); end if;

  perform public.send_email(addr, subj, p_text, extras);
  return true;
exception when others then
  insert into public.email_problems (to_person, subject, problem) values (p_to, p_subject, sqlerrm);
  return false;
end $$;

-- ---------- Small helpers ----------
-- The hour of the day (0–23) in the schedule's time zone.
create function public.local_hour(p_at timestamptz) returns int
language sql stable security definer set search_path = '' as $$
  select extract(hour from p_at at time zone coalesce((select timezone from public.settings order by year desc limit 1), 'America/Chicago'))::int
$$;

-- The next month whose requests haven't closed yet: what a test email is about.
create function public.next_open_month() returns date
language sql stable security definer set search_path = '' as $$
  select min(m)::date from generate_series(date_trunc('month', public.today_local()), date_trunc('month', public.today_local()) + interval '2 months', interval '1 month') m
   where public.request_deadline(m::date) >= public.today_local()
$$;

-- Is every day built with this month on the finished schedule?
create function public.month_is_saved(p_month date) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(bool_and(a.source is not distinct from 'confirmed'), false)
    from unnest(public.month_days(p_month)) x left join public.assignments a on a.day = x
$$;

-- Several things are a numbered list, one per line. One thing is just its line.
create function public.numbered(p_lines text[]) returns text
language sql immutable set search_path = '' as $$
  select case when cardinality(p_lines) = 1 then p_lines[1]
              else (select string_agg(i || '. ' || line, E'\n' order by i) from unnest(p_lines) with ordinality l (line, i)) end
$$;

-- For someone without a sign-in yet. Signing up with the address on file links them right away (link_auth_user).
create function public.sign_up_line(p_person public.people) returns text
language sql immutable set search_path = '' as $$
  select case when p_person.auth_user_id is null then
    format(E'\n\nYou don''t have a sign-in yet. Open the link, choose "Create an account" and use this email address. That links you to %s right away.',
           p_person.initials) else '' end
$$;

-- ---------- What someone has so far for a month ----------
-- One line each: a weekend package, or single day, they're on call; and each request that's waiting, or approved for
-- days off. An approved call request isn't listed again, since its days are the call they're on. Denied ones aren't theirs.
-- "For the month" is anything on the month's own dates, or on days built with it (Mar 4 goes with the weekend of Feb 26).
create function public.month_so_far(p_person uuid, p_month date) returns text[]
language sql stable security definer set search_path = '' as $$
  with span as (
    select array(select g::date from generate_series(p_month, p_month + interval '1 month' - interval '1 day', interval '1 day') g)
           || public.month_days(p_month) as days
  ), lines as (
    select min(a.day) as first_day, null::timestamptz as sent, 'On call ' || public.days_text(array_agg(a.day)) as line
      from public.assignments a, span
     where a.person_id = p_person and a.day = any (span.days)
     group by coalesce(public.package_friday(a.day), a.day)
    union all
    select d.days[1], q.created_at,
           case when q.status = 'withdrawal_pending' then 'Withdraw ' || public.kind_text(q.type)
                else upper(left(public.kind_text(q.type), 1)) || substr(public.kind_text(q.type), 2) end
             || ' ' || public.days_text(d.days)
             || case when q.status = 'approved' then ': approved' else ': waiting for a decision' end
      from public.requests q cross join span
      cross join lateral (select case when q.status = 'approved' then public.live_days(q) else q.days end as days) d
     where q.person_id = p_person and d.days && span.days
       and (q.status in ('pending', 'withdrawal_pending') or (q.status = 'approved' and q.type <> 'call'))
  )
  select coalesce(array_agg(line order by first_day, sent nulls first), '{}') from lines
$$;

-- ---------- Composing and sending one ----------
-- The reminder. A test (p_test) goes out whatever their Settings say, and its subject starts with "[test]".
create function public.email_reminder(p_person uuid, p_month date, p_test boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  p public.people;
  m_name text := to_char(p_month, 'FMMonth');
  closes text := to_char(public.request_deadline(p_month), 'Dy Mon FMDD');
  mine text[] := public.month_so_far(p_person, p_month);
begin
  select * into p from public.people where id = p_person;
  return public.email_person(p_person, case when not p_test then 'reminder_10th' end,
    format('%sCall schedule: %s requests are due %s', case when p_test then '[test] ' else '' end, m_name, closes),
    format(E'Call and no-call requests for %s close at the end of %s. A weekend that starts in %s counts as %s.\n\n'
           'Vacation has no deadline, but ask by then if you can, because the schedule is made around it.\n\n%s%s',
      to_char(p_month, 'FMMonth YYYY'), closes, m_name, m_name,
      case when cardinality(mine) > 0 then format(E'So far for %s:\n%s', m_name, public.numbered(mine))
           else format('You haven''t asked for anything in %s yet. If any days work for you, there''s nothing to do.', m_name) end,
      public.sign_up_line(p)),
    p_link => to_char(p_month, '"#month="YYYY-MM'));
end $$;

-- The round-up. First what holds up the month (the same test Save month makes), then everything else that's waiting.
-- Its link opens the first request this scheduler can decide; Next steps through the rest from there.
create function public.email_roundup(p_person uuid, p_month date, p_test boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  p public.people;
  m_name text := to_char(p_month, 'FMMonth');
  closes date := public.request_deadline(p_month);
  this_month text[]; other text[]; all_later boolean; first_one uuid;
  n int; n_other int; subj text; body text;
begin
  select * into p from public.people where id = p_person;
  with waiting as (
    select q.id, q.days, q.created_at, q.person_id,
           (q.days || case when q.type = 'vacation' then public.blocked_weekend_days(q.days) else '{}' end) && public.month_days(p_month) as now,
           format('%s: %s%s %s.%s%s', w.initials, case when q.status = 'withdrawal_pending' then 'withdraw ' else '' end,
                  public.kind_text(q.type), public.days_text(q.days),
                  case when q.status = 'pending' then format(' Sent %s.', public.when_text(q.created_at)) else '' end,
                  case when q.person_id = p_person then ' Yours, so another scheduler decides.' else '' end) as line
      from public.requests q join public.people w on w.id = q.person_id
     where q.status in ('pending', 'withdrawal_pending')
  )
  select coalesce(array_agg(line order by days[1], created_at) filter (where now), '{}'),
         coalesce(array_agg(line order by days[1], created_at) filter (where not now), '{}'),
         bool_and(days[1] >= p_month) filter (where not now),
         (array_agg(id order by now desc, days[1], created_at) filter (where person_id <> p_person))[1]
    into this_month, other, all_later, first_one from waiting;
  n := cardinality(this_month);
  n_other := cardinality(other);

  subj := case
    when n > 0 then format('%s %s to decide for %s', n, case when n = 1 then 'request' else 'requests' end, m_name)
                    || case when n_other > 0 then format(', %s for %s', n_other, case when all_later then 'later' else 'other months' end) else '' end
    when n_other > 0 then format('%s %s to decide, none for %s', n_other, case when n_other = 1 then 'request' else 'requests' end, m_name)
    else format('nothing is waiting for %s', m_name) end;
  body := concat_ws(E'\n\n',
    case when n > 0 then format(E'Waiting for %s. The month can''t be saved until %s decided:\n%s',
                                m_name, case when n = 1 then 'it''s' else 'each one is' end, public.numbered(this_month))
         when public.month_is_saved(p_month) then format('Nothing is waiting for %s, and its schedule is already saved.', m_name)
         else format('Nothing is waiting for %s, so the month is ready to build.', m_name) end,
    case when n_other > 0 then format(E'%s:\n%s', case when all_later then 'Later months' else 'Other months' end, public.numbered(other)) end,
    case when public.today_local() > closes then format('Requests for %s closed at the end of %s.', m_name, to_char(closes, 'Dy Mon FMDD'))
         else format('Requests for %s stay open until the end of %s.', m_name,
                     case when public.today_local() = closes then 'today' else to_char(closes, 'Dy Mon FMDD') end)
              || case when coalesce(p.notify ->> 'new_requests', 'true') <> 'false' then ' Anything new still emails you right away.' else '' end end)
    || public.sign_up_line(p);

  return public.email_person(p_person, case when not p_test then 'roundup_15th' end,
    case when p_test then '[test] ' else '' end || 'Call schedule: ' || subj, body,
    p_request => first_one, p_link => to_char(p_month, '"#month="YYYY-MM'));
end $$;

-- ---------- Sending a month's emails ----------
-- One month's reminder or round-up, to everyone who should get it and hasn't. Returns who it was emailed to.
-- Each person is noted before their email is put together, so two runs at once can't both send it. One that fails is
-- kept in email_problems, isn't tried again, and doesn't stop the others.
create function public.send_month_reminder(p_kind text, p_month date) returns text[]
language plpgsql security definer set search_path = '' as $$
declare who record; ok boolean; done text[] := '{}';
begin
  if p_kind = 'reminder_10th' and public.month_is_saved(p_month) then return done; end if;  -- too late to ask
  for who in
    select p.id, p.initials from public.people p
     where coalesce(p.active_from, p_month) < p_month + interval '1 month' and coalesce(p.active_to, p_month) >= p_month
       and exists (select 1 from public.user_roles ur where ur.person_id = p.id
                      and case when p_kind = 'reminder_10th' then ur.role = 'call_taker'
                               else ur.role in ('call_scheduler', 'vacation_scheduler', 'admin') end)
     order by p.initials
  loop
    insert into public.reminders_sent (kind, month, person_id) values (p_kind, p_month, who.id) on conflict do nothing;
    if not found then continue; end if;
    begin
      ok := case when p_kind = 'reminder_10th' then public.email_reminder(who.id, p_month) else public.email_roundup(who.id, p_month) end;
    exception when others then
      insert into public.email_problems (to_person, subject, problem) values (who.id, format('%s for %s', p_kind, to_char(p_month, 'YYYY-MM')), sqlerrm);
      ok := false;
    end;
    if ok then
      update public.reminders_sent set emailed = true where kind = p_kind and month = p_month and person_id = who.id;
      done := done || who.initials;
    end if;
  end loop;
  return done;
end $$;

-- What the hourly job runs. From 7 AM on, sends what's due for this month and the two after it (a deadline early in the
-- month puts its reminder in the month before that).
create function public.send_reminders(p_hour int default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m date; closes date; today date := public.today_local();
begin
  if coalesce(p_hour, public.local_hour(now())) < 7 then return; end if;
  for i in 0..2 loop
    m := (date_trunc('month', today) + make_interval(months => i))::date;
    closes := public.request_deadline(m);
    if today between closes - 5 and closes then perform public.send_month_reminder('reminder_10th', m); end if;
    if today between closes and closes + 5 then perform public.send_month_reminder('roundup_15th', m); end if;
  end loop;
end $$;

-- ---------- A test, on any day ----------
-- select public.test_reminder('10th');   the next open month's reminder, to MW only
-- select public.test_reminder('15th');   its round-up, as it stands now, to MW only
create function public.test_reminder(p_which text) returns text
language plpgsql security definer set search_path = '' as $$
declare mw uuid := (select id from public.people where initials = 'MW'); m date := public.next_open_month(); ok boolean;
begin
  if p_which is null or p_which not in ('10th', '15th') then raise exception 'Say which one: ''10th'' or ''15th''.'; end if;
  ok := case when p_which = '10th' then public.email_reminder(mw, m, true) else public.email_roundup(mw, m, true) end;
  return case when ok then format('Sent MW a test of the email for %s. Nobody else was emailed.', to_char(m, 'FMMonth YYYY'))
              else 'Nothing was sent. Look in email_problems, and check that MW has an email address.' end;
end $$;

-- ---------- Access ----------
-- Only the job and the SQL editor use these: nobody using the website can call them.
revoke execute on function public.email_person(uuid, text, text, text, uuid, uuid, text), public.local_hour(timestamptz),
  public.next_open_month(), public.month_is_saved(date), public.numbered(text[]), public.sign_up_line(public.people),
  public.month_so_far(uuid, date), public.email_reminder(uuid, date, boolean), public.email_roundup(uuid, date, boolean),
  public.send_month_reminder(text, date), public.send_reminders(int), public.test_reminder(text)
  from public, anon, authenticated;

-- ---------- The job ----------
select cron.schedule('reminders', '0 * * * *', 'select public.send_reminders()');
