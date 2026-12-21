-- #35 A day someone already holds can't be requested: it's a swap with them (plan agreed with Matt, Dec 21, 2026).
--
-- The model: call requests are only for open days, and they go to the schedulers. A day someone already holds is
-- theirs, whether it came from an approved request or the finished schedule; getting it is a swap between the two
-- people, covering only the days named, with no scheduler approval.
--
-- 1. submit_request refuses a call request that covers someone else's day, and names who has it.
-- 2. A held Thursday after a weekend is kept by its holder, like a held Monday before (#24): a request covers the open
--    days. (The package rules already leave out Thanksgiving and give a holiday Monday to the weekend before it, so
--    this only comes up when a scheduler put someone on that Thursday alone.)
-- 3. A swap can now just ask for the other person's days (propose_swap with no days of your own). Nothing changes
--    until they confirm, as with any swap. It works up to the day itself, after the request deadline too.
-- 4. The swap emails (#6) say who takes what in either direction.

-- ---------- The Monday before and the Thursday after ----------
-- Kept by whoever already has them. (The name stays, so everything that uses it gets the Thursday too.)
create or replace function public.without_taken_monday(p_person uuid, p_days date[]) returns date[]
language sql stable security definer set search_path = '' as $$
  select array_agg(x order by x) from unnest(p_days) x
   where not (((extract(isodow from x) = 1 and x + 4 = any (p_days)) or (extract(isodow from x) = 4 and x - 6 = any (p_days)))
              and exists (select 1 from public.assignments where day = x and person_id <> p_person))
$$;

-- ---------- Making a request: someone else's day is refused ----------
create or replace function public.submit_request(p_type public.request_type, p_start date, p_end date default null, p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := public.my_person_id();
  v_days date[];
  v_role public.app_role;
  v_id uuid;
  v_friday date;
  v_deadline date;
  v_clash date[];
  v_call date[];
  v_held text;
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;
  if p_start is null then raise exception 'Choose a day.'; end if;
  if p_end is not null and p_end < p_start then raise exception 'The end date is before the start date.'; end if;

  if p_type = 'vacation' then
    p_end := coalesce(p_end, p_start);
    select array_agg(g::date order by g) into v_days from generate_series(p_start, p_end, interval '1 day') g;
    v_role := case when public.person_has_role(me, 'vacation_scheduler') then 'call_scheduler' else 'vacation_scheduler' end;
  else
    if p_end <> p_start then raise exception 'Ask for one day or one weekend at a time.'; end if;
    v_days := public.request_days(me, p_type, p_start);
    v_friday := public.package_friday(p_start);
    v_deadline := public.days_deadline(v_days);
    if public.today_local() > v_deadline then
      raise exception 'Requests for % closed on %. Arrange a swap instead.',
        case when v_friday is null then to_char(p_start, 'FMMonth YYYY') else 'the weekend of ' || to_char(v_friday, 'Dy Mon FMDD') end,
        to_char(v_deadline, 'Mon FMDD');
    end if;
    -- #35: a day someone already holds is theirs. Getting it is a swap with them, not a request to the schedulers.
    if p_type = 'call' then
      select string_agg(format('%s already has %s', initials, public.days_text(days)), '; ' order by days[1]) into v_held
        from (select p.initials, array_agg(a.day order by a.day) as days
                from public.assignments a join public.people p on p.id = a.person_id
               where a.day = any (v_days) and a.person_id <> me
               group by p.initials) h;
      if v_held is not null then
        raise exception '%. A day someone already has can''t be requested: ask them to swap instead.', v_held;
      end if;
    end if;
    v_role := case when public.person_has_role(me, 'call_scheduler') then 'vacation_scheduler' else 'call_scheduler' end;
  end if;

  select array_agg(x order by x) into v_clash from unnest(v_days) x where x < public.today_local();
  if v_clash is not null then
    raise exception '% already passed, so it can''t be asked for now.', public.days_text(v_clash);
  end if;

  -- one request at a time per person, so two quick clicks can't both pass the checks below
  perform 1 from public.people where id = me for update;
  if p_type = 'vacation' and v_days <@ (select coalesce(array_agg(x), '{}') from public.requests o, unnest(public.live_days(o)) x
                                         where o.person_id = me and o.type = 'vacation' and o.status in ('pending', 'approved', 'withdrawal_pending')) then
    raise exception 'You already have a vacation request for these days.';
  end if;
  v_clash := public.request_clash(me, p_type, v_days);
  if v_clash is not null then
    raise exception 'You already have a request that includes %. Delete or withdraw that one first.', public.days_text(v_clash);
  end if;

  -- Time off on a day you're already on call: find someone to take the call first, then ask.
  if p_type <> 'call' then
    select array_agg(day) into v_call from public.assignments where person_id = me and day = any (v_days);
    if v_call is not null then
      raise exception 'You''re on call %. Swap that call with someone first, then ask for the time off.', public.days_text(v_call);
    end if;
  end if;
  if p_type = 'vacation' then
    select array_agg(day) into v_call from public.assignments where person_id = me and day = any (public.newly_blocked(me, v_days));
    if v_call is not null then
      raise exception 'You''re on call %, in a weekend this vacation would block. Swap that call with someone first, then ask for the time off.',
        public.days_text(v_call);
    end if;
  end if;

  insert into public.requests (person_id, type, days, note, approver_role)
  values (me, p_type, v_days, nullif(trim(p_note), ''), v_role)
  returning id into v_id;
  perform public.email_new_request(v_id);
  return v_id;
end $$;

-- ---------- Swap wording, either direction ----------
-- What the person being asked would do: "take Tue Mar 2, and give JG Wed Mar 10 in return", or "give JG Wed Mar 10".
create or replace function public.swap_text(s public.swaps) returns text
language sql stable security definer set search_path = '' as $$
  select case when cardinality(s.give_days) > 0
    then 'take ' || public.days_text(s.give_days)
      || case when cardinality(s.take_days) > 0
              then ', and give ' || (select initials from public.people where id = s.from_person) || ' ' || public.days_text(s.take_days) || ' in return'
              else '' end
    else 'give ' || (select initials from public.people where id = s.from_person) || ' ' || public.days_text(s.take_days) end
$$;

-- Who takes what: "TC takes Tue Mar 2 from JG, and JG takes Wed Mar 10 from TC".
create function public.swap_moves(s public.swaps) returns text
language sql stable security definer set search_path = '' as $$
  select concat_ws(', and ',
    case when cardinality(s.give_days) > 0 then format('%s takes %s from %s', t.initials, public.days_text(s.give_days), f.initials) end,
    case when cardinality(s.take_days) > 0 then format('%s takes %s from %s', f.initials, public.days_text(s.take_days), t.initials) end)
    from public.people f, public.people t where f.id = s.from_person and t.id = s.to_person
$$;

-- ---------- Swaps: asking for someone's days ----------
-- A swap needs at least one day moving, either way. (It used to need one of the offerer's own days.)
alter table public.swaps drop constraint swaps_give_days_check;
alter table public.swaps add constraint swaps_some_day check (cardinality(give_days) + cardinality(take_days) > 0);

create or replace function public.propose_swap(p_to uuid, p_give date[], p_take date[] default '{}', p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id(); v_id uuid; v_past date[]; s public.swaps; who text;
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;
  if p_to = me then raise exception 'Pick someone else to swap with.'; end if;
  -- #35: a swap can also just ask for the other person's days, with none of yours in return.
  p_give := coalesce(p_give, '{}'); p_take := coalesce(p_take, '{}');
  if cardinality(p_give) + cardinality(p_take) = 0 then raise exception 'Pick at least one day.'; end if;
  if (select count(*) from public.assignments where day = any (p_give) and person_id = me) <> cardinality(p_give) then
    raise exception 'You can only give away days you are on call.';
  end if;
  if (select count(*) from public.assignments where day = any (coalesce(p_take, '{}')) and person_id = p_to) <> coalesce(cardinality(p_take), 0) then
    raise exception 'You can only take back days the other person is on call.';
  end if;
  select array_agg(x order by x) into v_past from unnest(p_give || coalesce(p_take, '{}')) x where x < public.today_local();
  if v_past is not null then raise exception '% already passed, so it can''t be swapped.', public.days_text(v_past); end if;
  insert into public.swaps (from_person, to_person, give_days, take_days, note)
  values (me, p_to, p_give, coalesce(p_take, '{}'), nullif(trim(p_note), ''))
  returning * into s;
  v_id := s.id;

  -- The other person (#6)
  select initials into who from public.people where id = me;
  perform public.email_person(p_to, 'swaps',
    case when cardinality(s.give_days) > 0 then format('Call schedule: %s asks you to take %s', who, public.days_text(s.give_days))
         else format('Call schedule: %s asks you for %s', who, public.days_text(s.take_days)) end,
    format(E'%s asks you to %s.%s\n\nConfirm or decline it on My requests. Nothing changes until you confirm.',
      who, public.swap_text(s), public.note_line(who, s.note)), null, me);
  return v_id;
end $$;

create or replace function public.respond_swap(p_id uuid, p_accept boolean, p_give_up date[] default '{}') returns public.swap_status
language plpgsql security definer set search_path = '' as $$
declare
  s public.swaps;
  unseen date[];
  v_past date[];
  from_i text;
  to_i text;
begin
  select * into s from public.swaps where id = p_id for update;
  if not found or s.to_person is distinct from public.my_person_id() then raise exception 'Swap not found.'; end if;
  if s.status <> 'proposed' then raise exception 'This swap is no longer open.'; end if;
  select initials into from_i from public.people where id = s.from_person;
  select initials into to_i from public.people where id = s.to_person;
  if not p_accept then
    update public.swaps set status = 'declined', responded_at = now() where id = p_id;
    perform public.email_person(s.from_person, 'swaps',  -- #6
      format('Call schedule: %s declined your swap', to_i),
      format('%s declined your swap: %s. Nothing changed on the schedule.', to_i, public.swap_moves(s)), null, s.to_person);
    return 'declined';
  end if;
  select array_agg(x order by x) into v_past from unnest(s.give_days || s.take_days) x where x < public.today_local();
  if v_past is not null then
    raise exception '% already passed, so this swap can''t go through. Decline it instead.', public.days_text(v_past);
  end if;
  perform 1 from public.people where id in (s.from_person, s.to_person) order by id for no key update;
  if (select count(*) from public.assignments where day = any (s.give_days) and person_id = s.from_person) <> cardinality(s.give_days)
     or (select count(*) from public.assignments where day = any (s.take_days) and person_id = s.to_person) <> cardinality(s.take_days) then
    raise exception 'The schedule changed since this swap was proposed.';
  end if;
  select array_agg(day) into unseen from public.days_off(s.to_person, s.give_days) where not (day = any (coalesce(p_give_up, '{}')));
  if unseen is not null then
    raise exception 'You''re %. Taking this call ends your time off on that day. Refresh the page, then confirm again if that''s what you want.',
      public.days_off_text(s.to_person, unseen);
  end if;
  -- Time off comes off first, then the call goes on. Asking for someone's day back counts as agreeing to it.
  -- Blocked weekends follow by themselves: a week that's no longer full stops blocking them.
  delete from public.unavailable_days
   where (person_id = s.to_person and day = any (s.give_days))
      or (person_id = s.from_person and day = any (s.take_days));
  update public.assignments set person_id = s.to_person, swap_id = s.id, updated_at = now() where day = any (s.give_days);
  update public.assignments set person_id = s.from_person, swap_id = s.id, updated_at = now() where day = any (s.take_days);
  update public.swaps set status = 'confirmed', responded_at = now() where id = p_id;

  -- #6: the person who offered it, and the schedulers who aren't in it
  perform public.email_person(s.from_person, 'swaps',
    format('Call schedule: %s confirmed your swap', to_i),
    format('%s confirmed your swap: %s. It''s on the schedule now.', to_i, public.swap_moves(s)), null, s.to_person);
  perform public.email_schedulers('others_swaps',
    format('Call schedule: %s and %s swapped', from_i, to_i),
    format('%s and %s swapped: %s. It''s on the schedule now.', from_i, to_i, public.swap_moves(s)),
    null, s.to_person, array[s.from_person, s.to_person]);
  return 'confirmed';
end $$;

create or replace function public.cancel_swap(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare s public.swaps;
begin
  update public.swaps set status = 'cancelled', responded_at = now()
   where id = p_id and from_person = public.my_person_id() and status = 'proposed'
  returning * into s;
  if not found then raise exception 'Swap not found or no longer open.'; end if;
  perform public.email_person(s.to_person, 'swaps',  -- #6
    format('Call schedule: %s cancelled the swap', (select initials from public.people where id = s.from_person)),
    format('%s cancelled the swap they offered you: %s. Nothing changed on the schedule.',
      (select initials from public.people where id = s.from_person), public.swap_moves(s)), null, s.from_person);
end $$;

revoke execute on function public.swap_moves(public.swaps) from public, anon, authenticated, service_role;
