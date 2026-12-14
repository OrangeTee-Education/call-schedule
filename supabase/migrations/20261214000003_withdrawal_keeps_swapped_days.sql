-- Withdrawing an approved call request releases only the days the requester still holds.
create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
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
      -- release only the days the requester still holds (a day already swapped away stays with its new taker)
      delete from public.assignments where request_id = r.id and person_id = r.person_id;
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
