-- #32 Build the month's schedule on the calendar (agreed with Matt, Dec 20, 2026). Replaces Enter schedule.
--
-- Any scheduler (PC, PD or MW) builds a month by clicking days on the calendar. The month being built is a draft that
-- only its owner can see, kept here so it survives a closed browser or a computer that wipes it, and can be picked up
-- on another computer. Save month shows it to everyone: every day of the month becomes confirmed.
--
-- The month a day is built in is its weekend package's Friday's month (as for deadlines, #24). February 2027 is
-- Feb 1–28 plus Thu Mar 4, the Thursday after the Feb 26 weekend; Thu Feb 4 went with the Jan 29 weekend.
--
-- Saving is refused, with every reason listed, while:
--   • any day of the month is still open
--   • a request that touches the month is waiting for a decision (#22)
--   • someone is put on call on a day they're off (#22)
--   • a day that has passed would switch to someone else (#41)
--   • a day that came from a swap would switch to someone else: a swap is an agreement between two people
-- Approved call and holiday sign-ups are never filled over by a package, but the scheduler can give one of those days
-- to someone else on purpose. That happens when the month is saved, and the person who loses the day gets an email
-- saying so, and so does whoever approved it. Every change is in the audit log.
-- A saved month can be built again: days still to come can change, and Save month runs the same checks.

-- ---------- Which month a day is built in ----------

-- The first of the month whose schedule this day is part of: its weekend package's Friday's month, or its own.
create function public.schedule_month(d date) returns date
language sql stable security definer set search_path = '' as $$
  select date_trunc('month', coalesce(public.package_friday(d), d))::date
$$;

-- Every day built with this month. Days before the app's first year (2027) aren't on the schedule at all.
create function public.month_days(p_month date) returns date[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(x order by x), '{}')
    from (select g::date as x
            from generate_series(date_trunc('month', p_month) - interval '7 days',
                                 date_trunc('month', p_month) + interval '1 month' + interval '6 days', interval '1 day') g) s
   where public.schedule_month(x) = date_trunc('month', p_month)::date
     and extract(year from x) >= (select min(year) from public.settings)
$$;

-- ---------- Drafts: a month being built, seen only by whoever is building it ----------

create table public.month_drafts (
  person_id uuid not null references public.people (id) on delete cascade,
  month date not null check (month = date_trunc('month', month)::date),
  days jsonb not null default '{}'::jsonb,   -- {"2027-02-01": "<person id>", ...}: only the days this draft changes
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (person_id, month)
);
alter table public.month_drafts enable row level security;
create policy "only its owner reads a draft" on public.month_drafts
  for select to authenticated using (person_id = public.my_person_id());
revoke all on public.month_drafts from anon;
revoke insert, update, delete on public.month_drafts from authenticated;

-- When each month was saved, and by whom. Everyone can see this.
create table public.month_saves (
  id bigint generated always as identity primary key,
  month date not null,
  saved_by uuid not null references public.people (id),
  saved_at timestamptz not null default now(),
  changed int not null,   -- days whose person changed
  moved jsonb not null default '[]'::jsonb   -- [{day, from, to}]: days taken from someone who had them
);
create index month_saves_month_idx on public.month_saves (month);
alter table public.month_saves enable row level security;
create policy "signed-in users read" on public.month_saves for select to authenticated using (true);
revoke all on public.month_saves from anon;
revoke insert, update, delete on public.month_saves from authenticated;

create trigger audit after insert or update or delete on public.month_saves for each row execute function public.audit_row();

-- Keep the draft for this month. An empty one is dropped.
create function public.save_draft(p_month date, p_days jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id(); m date := date_trunc('month', p_month)::date; bad text;
begin
  if me is null or not public.is_scheduler() then raise exception 'Only PC, PD or MW can build a month.'; end if;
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

-- ---------- Saving a month ----------

-- p_days: {"2027-02-01": "<person id>", ...}, the days the scheduler changed. Every other day keeps who is on it.
-- Returns {saved, changed, moved: [{day, from, to}], emailed: [initials]}.
create function public.save_month(p_month date, p_days jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  my_initials text := (select initials from public.people where id = me);
  m date := date_trunc('month', p_month)::date;
  m_name text := to_char(date_trunc('month', p_month), 'FMMonth YYYY');
  v_days date[] := public.month_days(p_month);
  bad text; open_days text; waiting text; off text; passed text; swapped text;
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

  select string_agg(format('• %s: %s is on it, so it can''t be switched to %s', to_char(mp.day, 'Dy Mon FMDD'), a.initials, b.initials),
                    E'\n' order by mp.day) into passed
    from pg_temp.month_plan mp join public.people a on a.id = mp.now_person join public.people b on b.id = mp.new_person
   where mp.day < public.today_local() and mp.new_person <> mp.now_person;

  select string_agg(format('• %s: %s has it from a swap, so it stays with %s', to_char(mp.day, 'Dy Mon FMDD'), a.initials, a.initials),
                    E'\n' order by mp.day) into swapped
    from pg_temp.month_plan mp join public.people a on a.id = mp.now_person
   where mp.swap_id is not null and mp.new_person <> mp.now_person and mp.day >= public.today_local();

  if open_days is not null or waiting is not null or off is not null or passed is not null or swapped is not null then
    raise exception '%', concat_ws(E'\n', format('Nothing was saved. %s isn''t ready yet.', m_name),
      'These days are still open: ' || open_days,
      'These requests need a decision first:' || E'\n' || waiting,
      'These people are on call on a day they''re off:' || E'\n' || off,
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
  -- Each email follows that person's "When one of my requests is approved or denied" setting.
  for r in
    select pp.id, pp.email, pp.initials, pp.notify,
           string_agg(format('%s (now %s)', to_char(mp.day, 'Dy Mon FMDD'), b.initials), ', ' order by mp.day) as days,
           bool_or(mp.request_id is not null) as from_request,
           bool_or(mp.source = 'committed' and mp.request_id is null) as from_signup
      from pg_temp.month_plan mp join public.people pp on pp.id = mp.now_person join public.people b on b.id = mp.new_person
     where mp.new_person <> mp.now_person
     group by pp.id, pp.email, pp.initials, pp.notify
  loop
    if r.email is not null and coalesce(r.notify ->> 'decisions', 'true') <> 'false' and r.id <> me then
      perform public.send_email(r.email, format('Call schedule: a change to your %s call days', m_name),
        format(E'%s changed the %s call schedule, and these days are no longer yours:\n\n%s\n\n%sIf you''d like to talk it over, get in touch with %s.',
          my_initials, m_name, r.days,
          case when r.from_request then E'They came from your approved call request.\n\n'
               when r.from_signup then E'They came from the holiday sign-up.\n\n' else '' end,
          my_initials));
      v_emailed := v_emailed || r.initials;
    end if;
  end loop;
  for r in
    select ap.id, ap.email, ap.initials, ap.notify, string_agg(distinct who.initials, ', ') as whose,
           string_agg(format('%s (%s to %s)', to_char(mp.day, 'Dy Mon FMDD'), who.initials, b.initials), ', ' order by mp.day) as days
      from pg_temp.month_plan mp
      join public.requests q on q.id = mp.request_id
      join public.people ap on ap.id = q.decided_by
      join public.people who on who.id = mp.now_person
      join public.people b on b.id = mp.new_person
     where mp.new_person <> mp.now_person and q.decided_by <> me and q.decided_by <> mp.now_person
     group by ap.id, ap.email, ap.initials, ap.notify
  loop
    if r.email is not null and coalesce(r.notify ->> 'decisions', 'true') <> 'false' then
      perform public.send_email(r.email, format('Call schedule: %s moved days you approved', my_initials),
        format(E'%s changed the %s call schedule and moved days from a call request you approved for %s:\n\n%s',
          my_initials, m_name, r.whose, r.days));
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

-- ---------- Enter schedule goes away ----------
drop function public.import_confirmed(jsonb);

-- ---------- Access ----------
revoke execute on function public.schedule_month(date), public.month_days(date), public.save_draft(date, jsonb),
  public.save_month(date, jsonb) from public, anon;
grant execute on function public.schedule_month(date), public.month_days(date), public.save_draft(date, jsonb),
  public.save_month(date, jsonb) to authenticated;
