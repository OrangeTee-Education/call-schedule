-- #75 Every swap email links to its offer: '#swap=<id>' opens it on the calendar, where Confirm and Decline are now (plan
-- agreed with Matt, Dec 23, 2026). Before this, a swap email's link only opened the app. Who is emailed, and when,
-- doesn't change, and neither does who can answer or cancel an offer.
--
-- Also keeps when someone acknowledged the answer to their offer (at the end).
--
-- Deploy the send-email function first: the version before #75 refuses this link, so the email wouldn't be sent.

-- ---------- email_schedulers can link to something other than a request ----------
-- As before (#6), plus p_link, which it hands to email_person (#7).
drop function public.email_schedulers(text, text, text, uuid, uuid, uuid[]);
create function public.email_schedulers(p_kind text, p_subject text, p_text text, p_request uuid default null,
                                        p_from uuid default null, p_except uuid[] default '{}', p_link text default null) returns text[]
language plpgsql security definer set search_path = '' as $$
declare s record; sent text[] := '{}';
begin
  for s in
    select distinct p.id, p.initials from public.people p join public.user_roles ur on ur.person_id = p.id
     where ur.role in ('call_scheduler', 'vacation_scheduler', 'admin') and not (p.id = any (coalesce(p_except, '{}')))
     order by p.initials
  loop
    if public.email_person(s.id, p_kind, p_subject, p_text, p_request, p_from, p_link) then sent := sent || s.initials; end if;
  end loop;
  return sent;
end $$;
revoke execute on function public.email_schedulers(text, text, text, uuid, uuid, uuid[], text) from public, anon, authenticated, service_role;

-- ---------- Offering a swap ----------
-- As before (#36), plus the link, and the email says to answer on the calendar.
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
    case when cardinality(s.give_days) > 0 and cardinality(s.take_days) > 0  -- #36
           then format('Call schedule: %s offers you a trade: %s for your %s', who, public.days_text(s.give_days), public.days_text(s.take_days))
         when cardinality(s.give_days) > 0 then format('Call schedule: %s asks you to take %s', who, public.days_text(s.give_days))
         else format('Call schedule: %s asks you for %s', who, public.days_text(s.take_days)) end,
    format(E'%s asks you to %s.%s\n\nThe link below opens it on the calendar, where you can confirm or decline it. Nothing changes until you confirm.',
      who, public.swap_text(s), public.note_line(who, s.note)), null, me, '#swap=' || v_id);  -- #75
  return v_id;
end $$;

-- ---------- Answering one ----------
-- As before (#35), plus the link in each email.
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
      format('%s declined your swap: %s. Nothing changed on the schedule.', to_i, public.swap_moves(s)), null, s.to_person, '#swap=' || s.id);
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
    format('%s confirmed your swap: %s. It''s on the schedule now.', to_i, public.swap_moves(s)), null, s.to_person, '#swap=' || s.id);
  perform public.email_schedulers('others_swaps',
    format('Call schedule: %s and %s swapped', from_i, to_i),
    format('%s and %s swapped: %s. It''s on the schedule now.', from_i, to_i, public.swap_moves(s)),
    null, s.to_person, array[s.from_person, s.to_person], '#swap=' || s.id);
  return 'confirmed';
end $$;

-- ---------- Cancelling one ----------
-- As before (#35), plus the link.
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
      (select initials from public.people where id = s.from_person), public.swap_moves(s)), null, s.from_person, '#swap=' || s.id);
end $$;

-- ---------- The answer stays on My requests until it's acknowledged ----------
-- Whoever made the offer sees how it was answered on My requests, until they click Acknowledge or its last day has
-- passed (Matt, Dec 24, 2026). This keeps the click, so it's the same on every device. It only takes the answer off
-- their list: the swap and the schedule don't change, and nobody is emailed.
alter table public.swaps add column acknowledged_at timestamptz;

create function public.acknowledge_swap(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.swaps set acknowledged_at = coalesce(acknowledged_at, now())
   where id = p_id and from_person = public.my_person_id() and status in ('confirmed', 'declined');
  if not found then raise exception 'There is no answer to a swap of yours to acknowledge.'; end if;
end $$;
revoke execute on function public.acknowledge_swap(uuid) from public, anon;
grant execute on function public.acknowledge_swap(uuid) to authenticated;
