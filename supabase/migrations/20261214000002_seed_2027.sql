-- Starting data: call takers, scheduler roles, 2027 settings, holidays and the holiday sign-up commitments
-- (sign-up sheet confirmed Dec 5, 2026). Emails are added later, which links each person's sign-in account.

insert into public.people (initials) values ('JG'), ('MW'), ('PC'), ('PD'), ('SC'), ('TC');

insert into public.user_roles (person_id, role)
select id, 'call_taker' from public.people;
insert into public.user_roles (person_id, role)
select id, 'call_scheduler' from public.people where initials = 'PC';
insert into public.user_roles (person_id, role)
select id, 'vacation_scheduler' from public.people where initials = 'PD';

insert into public.settings (year) values (2027);

insert into public.holidays (observed_date, actual_date, name, rule) values
  ('2027-01-01', '2027-01-01', 'New Year''s Day', 'friday'),
  ('2027-01-18', '2027-01-18', 'MLK Day', 'monday'),
  ('2027-02-15', '2027-02-15', 'Presidents'' Day', 'monday'),
  ('2027-05-31', '2027-05-31', 'Memorial Day', 'monday'),
  ('2027-06-18', '2027-06-19', 'Juneteenth (observed)', 'friday'),
  ('2027-07-05', '2027-07-04', 'Independence Day (observed)', 'monday'),
  ('2027-09-06', '2027-09-06', 'Labor Day', 'monday'),
  ('2027-10-11', '2027-10-11', 'Columbus Day', 'monday'),
  ('2027-11-11', '2027-11-11', 'Veterans Day', 'thursday_only'),
  ('2027-11-25', '2027-11-25', 'Thanksgiving', 'thanksgiving'),
  ('2027-12-24', '2027-12-25', 'Christmas (observed)', 'friday'),
  ('2027-12-31', '2028-01-01', 'New Year''s Day 2028 (observed)', 'friday');

-- Holiday commitments (Thanksgiving and Christmas are still open; Mon Dec 28, 2026 for New Year's is a 2026 day).
insert into public.assignments (day, person_id, source)
select v.day::date, p.id, 'committed'
from (values
  ('2027-01-01', 'JG'), ('2027-01-02', 'JG'), ('2027-01-03', 'JG'), ('2027-01-07', 'JG'),
  ('2027-01-15', 'SC'), ('2027-01-16', 'SC'), ('2027-01-17', 'SC'), ('2027-01-18', 'SC'), ('2027-01-21', 'SC'),
  ('2027-02-12', 'SC'), ('2027-02-13', 'SC'), ('2027-02-14', 'SC'), ('2027-02-15', 'SC'), ('2027-02-18', 'SC'),
  ('2027-05-28', 'TC'), ('2027-05-29', 'TC'), ('2027-05-30', 'TC'), ('2027-05-31', 'TC'), ('2027-06-03', 'TC'),
  ('2027-06-14', 'PD'), ('2027-06-18', 'PD'), ('2027-06-19', 'PD'), ('2027-06-20', 'PD'), ('2027-06-24', 'PD'),
  ('2027-07-02', 'MW'), ('2027-07-03', 'MW'), ('2027-07-04', 'MW'), ('2027-07-05', 'MW'), ('2027-07-08', 'MW'),
  ('2027-09-03', 'TC'), ('2027-09-04', 'TC'), ('2027-09-05', 'TC'), ('2027-09-06', 'TC'), ('2027-09-09', 'TC'),
  ('2027-10-08', 'PD'), ('2027-10-09', 'PD'), ('2027-10-10', 'PD'), ('2027-10-11', 'PD'), ('2027-10-14', 'PD'),
  ('2027-11-11', 'SC')
) as v (day, initials)
join public.people p on p.initials = v.initials;
