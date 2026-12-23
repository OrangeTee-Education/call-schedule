-- #66 The 2026 schedule, to look back at, with its own counts (agreed with Matt, Dec 23, 2026).
--
-- Who was on call each day comes from the monthly wall calendars, checked against the confirmed 2026 totals.
-- The days sit in assignments with 2027's, as confirmed days. The 2027 tally still starts at zero: each day counts only
-- in its own year.
--
-- There's no row for 2026 in settings, on purpose. The first year there is the first year whose months can be built
-- (month_days), so 2026 months can't be built, and January 2027 doesn't include Mon Dec 28, 2026.

-- ---------- Federal holidays, on the day they were observed ----------
insert into public.holidays (observed_date, actual_date, name, rule) values
  ('2026-01-01', '2026-01-01', 'New Year''s Day', 'thursday_only'),
  ('2026-01-19', '2026-01-19', 'MLK Day', 'monday'),
  ('2026-02-16', '2026-02-16', 'Presidents'' Day', 'monday'),
  ('2026-05-25', '2026-05-25', 'Memorial Day', 'monday'),
  ('2026-06-19', '2026-06-19', 'Juneteenth', 'friday'),
  ('2026-07-03', '2026-07-04', 'Independence Day (observed)', 'friday'),
  ('2026-09-07', '2026-09-07', 'Labor Day', 'monday'),
  ('2026-10-12', '2026-10-12', 'Columbus Day', 'monday'),
  ('2026-11-11', '2026-11-11', 'Veterans Day', 'other'),  -- a Wednesday
  ('2026-11-26', '2026-11-26', 'Thanksgiving', 'thanksgiving'),
  ('2026-12-25', '2026-12-25', 'Christmas', 'friday');

-- ---------- Who was on call: one line per month, one person per day from the 1st ----------
insert into public.assignments (day, person_id, source)
select make_date(2026, m.month, t.n::int), p.id, 'confirmed'
from (values
  ( 1, 'PD PC PC PC MW SC JG PC MW MW MW TC PD PC MW SC SC SC SC MW JG SC TC TC TC SC PD JG TC SC SC'), -- January
  ( 2, 'SC PC JG SC TC PC PC PC TC SC PD PC TC TC TC TC SC JG TC PD PD PD MW SC PD JG MW MW'), -- February
  ( 3, 'MW JG SC TC MW JG JG JG SC MW PD JG SC SC SC TC PD PC JG TC TC TC PC PD MW TC PC PC PC MW PD'), -- March
  ( 4, 'SC PC TC TC TC PD MW SC TC PD PD PD MW SC PC PD MW MW MW SC JG TC MW SC SC SC JG PD PC SC'), -- April
  ( 5, 'JG JG JG TC SC PD JG TC TC TC PC SC MW TC PC PC PC PD SC MW PC PD PD PD PD TC MW PD JG JG JG'), -- May
  ( 6, 'TC SC PC JG TC TC TC MW JG PD TC PD PD PD SC MW JG PD SC SC SC PC JG MW SC PC PC PC TC MW'), -- June
  ( 7, 'MW PC TC TC TC SC PC JG TC SC SC SC PD JG SC PC PD PD PD MW PC JG SC MW MW MW JG PD PC MW JG'), -- July
  ( 8, 'JG JG TC PD PC JG TC TC TC PC SC JG TC PC PC PC SC JG MW PC SC SC SC PD MW TC SC PD PD PD MW'), -- August
  ( 9, 'SC JG PD MW MW MW MW PD SC MW JG JG JG PD SC PC JG PC PC PC TC PD SC PC TC TC TC SC MW PD'), -- September
  (10, 'TC SC SC SC TC PD PC SC TC TC TC TC PD PC TC MW MW MW JG SC PC MW JG JG JG PD SC PC JG PD PD'), -- October
  (11, 'PD TC PD SC PD TC TC TC PC JG SC JG PC PC PC PD SC JG PC PD PD PD MW PD JG MW MW MW MW SC'), -- November
  (12, 'JG TC MW SC SC SC PC TC MW SC PC PC PC JG TC MW PC JG JG JG PD SC MW JG PD PD PD JG MW SC PD')  -- December
) as m (month, takers)
cross join lateral regexp_split_to_table(m.takers, ' ') with ordinality as t (initials, n)
join public.people p on p.initials = t.initials;

-- All or nothing: a day left out, or initials nobody has, stops the whole file.
do $$
begin
  if (select count(*) from public.assignments where extract(year from day) = 2026) <> 365 then
    raise exception 'Expected all 365 days of 2026.';
  end if;
end $$;

-- ---------- Counts, from 2026 on ----------
-- The same view as before, except that the years start at 2026.
create or replace view public.counts with (security_invoker = true) as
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
cross join (select generate_series(2026, 2035) as yr) y
left join public.day_credits dc
  on dc.person_id = p.id and dc.yr = y.yr and (s.scope = 'anticipated' or dc.source = 'confirmed')
group by y.yr, s.scope, p.id, p.initials;
