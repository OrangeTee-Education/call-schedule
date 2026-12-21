-- #36: a swap that goes both ways says so in its email's subject: "JG offers you a trade: Sat Mar 6 for your Sat Mar 13".
-- It used to read "JG asks you to take Sat Mar 6", the same as giving a day away. Trades themselves already worked in
-- the database: both sides move together when the other person confirms. propose_swap is otherwise unchanged.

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
    format(E'%s asks you to %s.%s\n\nConfirm or decline it on My requests. Nothing changes until you confirm.',
      who, public.swap_text(s), public.note_line(who, s.note)), null, me);
  return v_id;
end $$;
