-- #44 Any scheduler decides any request but their own (Matt, Dec 17, 2026).
--
-- PC, PD and MW can each approve or deny any waiting request, call, no call or vacation, and release or keep any
-- withdrawal. The only differences left: nobody decides their own request (MW included), and overruling stays as it
-- was: PD can overrule anyone and PD's decisions are final.
--
-- requests.approver_role is still filled in when a request is sent, but no longer decides who can approve it.
-- Enter schedule's refusal no longer names one scheduler per request, since any of them can decide it.

create or replace function public.can_decide(r public.requests) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare me uuid := public.my_person_id();
begin
  if me is null or me = r.person_id then return false; end if;  -- comes first, so it holds for admins too
  return public.is_scheduler();
end $$;

-- ---------- Entering the confirmed schedule (admin or call scheduler) ----------
-- p_rows: [{"day": "2027-01-01", "initials": "JG"}, ...]
-- A past day can be filled in, or the person on it confirmed, but not switched to someone else (#41).
create or replace function public.import_confirmed(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  row jsonb; d date; p uuid; prev record; n int := 0; mismatches jsonb := '[]'::jsonb;
  waiting text;
  off text;
  switched text;
begin
  if not (public.has_role('admin') or public.has_role('call_scheduler')) then
    raise exception 'Only the call scheduler or an admin can enter the confirmed schedule.';
  end if;
  for row in select * from jsonb_array_elements(p_rows) loop
    if not exists (select 1 from public.people where initials = upper(row->>'initials')) then
      raise exception 'Unknown initials "%" on %.', row->>'initials', (row->>'day')::date;
    end if;
  end loop;

  perform 1 from public.people order by id for no key update;

  -- Housekeeping: every waiting request that touches these days. A vacation also touches the weekends it would block.
  select string_agg(format('• %s: %s %s', pp.initials,
                           case when r.status = 'withdrawal_pending' then 'withdraw ' else '' end
                             || case r.type when 'no_call' then 'no call' else r.type::text end,
                           public.days_text(r.days)),
                    E'\n' order by r.days[1], pp.initials) into waiting
    from public.requests r join public.people pp on pp.id = r.person_id
   where r.status in ('pending', 'withdrawal_pending')
     and exists (
       select 1 from jsonb_array_elements(p_rows) x
        where (x->>'day')::date = any (r.days || case when r.type = 'vacation' then public.blocked_weekend_days(r.days) else '{}' end));

  select string_agg(format('• %s is %s', initials, public.days_off_text(id, days)), E'\n' order by initials) into off
    from (select pp.id, pp.initials, array_agg((x->>'day')::date) as days
            from jsonb_array_elements(p_rows) x join public.people pp on pp.initials = upper(x->>'initials')
           group by pp.id, pp.initials) s
   where public.days_off_text(id, days) is not null;

  select string_agg(format('• %s: %s is on it, so it can''t be switched to %s', to_char(a.day, 'Dy Mon FMDD'), pp.initials, upper(x->>'initials')),
                    E'\n' order by a.day) into switched
    from jsonb_array_elements(p_rows) x
    join public.assignments a on a.day = (x->>'day')::date
    join public.people pp on pp.id = a.person_id
   where a.day < public.today_local() and pp.initials <> upper(x->>'initials');

  if waiting is not null or off is not null or switched is not null then
    raise exception '%', concat_ws(E'\n', 'Nothing was saved.',
      'These requests need a decision first:' || E'\n' || waiting,
      'These people are on call on a day they''re off:' || E'\n' || off,
      'These days have passed:' || E'\n' || switched);
  end if;

  for row in select * from jsonb_array_elements(p_rows) loop
    d := (row->>'day')::date;
    select id into p from public.people where initials = upper(row->>'initials');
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
