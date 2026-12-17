-- Issue #45: a weekend with a Monday holiday includes the Monday before it, like any other weekend.
--
-- That makes it six days: the Monday before, Fri–Sun, the holiday Monday and the Thursday after. Call on Monday means
-- out early Tuesday, later Wednesday and early Thursday, and Friday would have been a late day anyway. The week before
-- a Monday holiday is no different, so leaving that Monday out gave the person a longer week than everyone else.
--
-- Unchanged: the weekend after a Monday holiday has no Monday before, because the holiday belongs to the weekend
-- before it. Friday holidays, Thanksgiving and Veterans Day are as they were.

-- ---------- The rule ----------
-- Days a request on day d covers.
-- call: the full package (Mon before + Fri–Sun + Thu after, with the holiday variations);
-- no_call: the block itself (Fri–Sun, plus a Monday holiday or Thanksgiving Thursday).
create or replace function public.package_days(d date, kind public.request_type) returns date[]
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
    -- the Monday before, unless it's a holiday that belongs to the weekend before this one
    if public.holiday_rule_on(f - 4) is distinct from 'monday' then result := result || (f - 4); end if;
    -- the Thursday after, unless it's a holiday of its own (Veterans Day)
    if public.holiday_rule_on(f + 6) is null then result := result || (f + 6); end if;
  end if;
  return (select array_agg(x order by x) from (select distinct unnest(result) x) s);
end $$;

-- ---------- People already signed up for a 2027 Monday holiday get the Monday before ----------
-- Only if they still have that holiday weekend, the Monday is open, and they aren't off then.
insert into public.assignments (day, person_id, source)
select v.day::date, p.id, 'committed'
  from (values
    ('2027-01-11', 'SC'),  -- MLK Day
    ('2027-02-08', 'SC'),  -- Presidents' Day
    ('2027-05-24', 'TC'),  -- Memorial Day
    ('2027-06-28', 'MW'),  -- Independence Day (observed)
    ('2027-08-30', 'TC'),  -- Labor Day
    ('2027-10-04', 'PD')   -- Columbus Day
  ) as v (day, initials)
  join public.people p on p.initials = v.initials
 where (select count(*) from public.assignments a where a.person_id = p.id and a.day between v.day::date + 4 and v.day::date + 7) = 4
   and not exists (select 1 from public.unavailable_days u where u.person_id = p.id and u.day = v.day::date)
on conflict (day) do nothing;
