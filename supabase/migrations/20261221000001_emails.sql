-- #6 Emails about requests, decisions, swaps and accounts (plan agreed with Matt, Dec 20, 2026).
--
-- The loop at the heart of the app: someone sends a request on the calendar, the schedulers get an email, a scheduler
-- taps its link and decides on the calendar, and the requester is emailed right away. Any later change to that
-- decision emails them too.
--
-- 1. One helper, email_person, that every app email goes through (save_month's too). It sends only if the person has
--    an address and hasn't switched that kind of email off in Settings, and never to the person who did the action.
--    If composing or queueing an email fails, the action still goes through: the problem goes in email_problems.
-- 2. Each action calls the helper itself (not a trigger on requests), because the action knows what happened, and a
--    trigger would also email people when Matt fixes data in the SQL editor.
-- 3. send_email takes optional extras for the send-email function: link (#request=<id>), reply_to and contact.
-- 4. A safety switch, on until launch: every app email goes to MW's address instead, with "[for PC]" at the start of
--    the subject and no reply-to. Turning it off is a launch step (#2):
--      update public.email_safety set send_all_to = null;
-- 5. Replies: hitting Reply reaches the person who caused the email, unless they've switched off "Let people reply to
--    my emails" in Settings (people.notify.replies, on unless it's false).
-- 6. Email addresses stay private: a person's email and notify can be read only by that person and the schedulers.
--    Everything else in people stays readable by everyone.
--
-- Who gets which email, and the setting that controls it:
--   a request is sent                 the schedulers, except the requester              new_requests
--   approved or denied                the requester, with the scheduler's note           decisions
--   a decision is overruled           the requester, and the scheduler overruled         decisions
--   asks to withdraw an approved one  the schedulers, except the requester              withdrawals
--   days released or kept after that  the requester                                      decisions
--   a swap is offered or cancelled    the other person                                   swaps
--   a swap is confirmed or declined   the person who offered it                          swaps
--   a swap is confirmed               the schedulers who aren't in it                    others_swaps
--   someone files an account request  the schedulers                                     new_accounts
--   an account request is approved    the new person ("Your Call Schedule account is ready")   always
-- Not emailed, on purpose: a receipt for your own request; a waiting request taken back; "already handled" to the
-- other schedulers; a denied account request. Taking back a vacation (#54) will use the same helper.

-- ---------- The safety switch ----------
-- One row. While send_all_to holds someone's initials, every app email goes to that person's address instead.
-- Nobody using the website can read or change it. Supabase's own sign-up and password emails aren't affected.
create table public.email_safety (
  one_row boolean primary key default true check (one_row),
  send_all_to text
);
alter table public.email_safety enable row level security;
revoke all on public.email_safety from anon, authenticated;
insert into public.email_safety (send_all_to) values ('MW');

-- Emails that couldn't be composed or queued. The action went through anyway. Read it in the SQL editor.
create table public.email_problems (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  to_person uuid,
  subject text,
  problem text
);
alter table public.email_problems enable row level security;
revoke all on public.email_problems from anon, authenticated;

-- ---------- Sending ----------
-- Queue one email with extras for the send-email function: link ('#request=<id>'), reply_to (one address) and contact
-- (initials for the footer). Unknown extras are dropped. The three-argument send_email stays for anything that uses it.
create function public.send_email(p_to text, p_subject text, p_text text, p_extras jsonb) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://lfobqwivmhoqedqspiie.supabase.co/functions/v1/send-email',
    body := jsonb_build_object('to', p_to, 'subject', p_subject, 'text', p_text)
            || jsonb_strip_nulls(jsonb_build_object('link', p_extras ->> 'link', 'reply_to', p_extras ->> 'reply_to',
                                                    'contact', p_extras ->> 'contact')),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-send-email-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'send_email_secret')),
    timeout_milliseconds := 15000)
$$;

create or replace function public.send_email(p_to text, p_subject text, p_text text) returns bigint
language sql security definer set search_path = '' as $$
  select public.send_email(p_to, p_subject, p_text, '{}'::jsonb)
$$;

-- Every app email goes through here. p_to and p_from are people; p_kind is the Settings key that switches this kind of
-- email off (null for a one-off that always goes, like "your account is ready"); p_request makes the link open that
-- request on the calendar; p_from is whoever caused the email: hitting Reply reaches them, if they allow it.
-- Returns true if the email was queued. Never raises: a problem is kept in email_problems, and the action goes on.
create function public.email_person(p_to uuid, p_kind text, p_subject text, p_text text,
                                    p_request uuid default null, p_from uuid default null) returns boolean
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
  if p_request is not null then extras := extras || jsonb_build_object('link', '#request=' || p_request); end if;

  perform public.send_email(addr, subj, p_text, extras);
  return true;
exception when others then
  insert into public.email_problems (to_person, subject, problem) values (p_to, p_subject, sqlerrm);
  return false;
end $$;

-- The same email to each scheduler (PC, PD and MW), except the people in p_except. Returns who it was queued for.
create function public.email_schedulers(p_kind text, p_subject text, p_text text, p_request uuid default null,
                                        p_from uuid default null, p_except uuid[] default '{}') returns text[]
language plpgsql security definer set search_path = '' as $$
declare s record; sent text[] := '{}';
begin
  for s in
    select distinct p.id, p.initials from public.people p join public.user_roles ur on ur.person_id = p.id
     where ur.role in ('call_scheduler', 'vacation_scheduler', 'admin') and not (p.id = any (coalesce(p_except, '{}')))
     order by p.initials
  loop
    if public.email_person(s.id, p_kind, p_subject, p_text, p_request, p_from) then sent := sent || s.initials; end if;
  end loop;
  return sent;
end $$;

-- ---------- Wording ----------
create function public.kind_text(p_type public.request_type) returns text
language sql immutable set search_path = '' as $$
  select case p_type when 'no_call' then 'no call' else p_type::text end
$$;

-- The days for a subject line: a weekend package by its weekend ("Fri Feb 12 – Sun Feb 14"), anything else in full.
create function public.subject_days(p_type public.request_type, p_days date[]) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    case when p_type <> 'vacation' then public.days_text(array(select x from unnest(p_days) x where public.block_friday(x) is not null)) end,
    public.days_text(p_days))
$$;

-- "PD's note: "...""
create function public.note_line(p_who text, p_note text) returns text
language sql immutable set search_path = '' as $$
  select case when nullif(trim(p_note), '') is not null then format(E'\n\n%s''s note: "%s"', p_who, trim(p_note)) else '' end
$$;

-- The notes a scheduler sees on the approval card (notes_for), as text for an email.
create function public.notes_text(r public.requests) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(concat_ws(E'\n\n',
      E'Can''t be approved until this changes:\n' || string_agg('• ' || n.rule || ': ' || n.note || '.', E'\n' order by n.i) filter (where n.level = 'block'),
      E'Approving goes against these rules. It''s your call:\n' || string_agg('• ' || n.rule || ': ' || n.note || '.', E'\n' order by n.i) filter (where n.level = 'note'),
      case when count(*) filter (where n.level in ('block', 'note')) = 0 then 'Fits the rules.' end,
      string_agg(n.rule || ': ' || n.note || '.', E'\n' order by n.i) filter (where n.level = 'info')), ''), 'Fits the rules.')
    from public.notes_for(r) with ordinality n (rule, level, note, i)
$$;

-- "Mon Dec 21 at 3:05 PM", in the schedule's time zone.
create function public.when_text(p_at timestamptz) returns text
language sql stable security definer set search_path = '' as $$
  select to_char(p_at at time zone coalesce((select timezone from public.settings order by year desc limit 1), 'America/Chicago'),
                 'Dy Mon FMDD "at" FMHH12:MI AM')
$$;

-- A new request, to the schedulers who can decide it.
create function public.email_new_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.requests; who text;
begin
  select * into r from public.requests where id = p_id;
  select initials into who from public.people where id = r.person_id;
  perform public.email_schedulers('new_requests',
    format('Call schedule: %s asks for %s %s', who, public.kind_text(r.type), public.subject_days(r.type, r.days)),
    format(E'%s asks for %s: %s.%s\n\n%s\n\nSent %s.',
      who, public.kind_text(r.type), public.days_text(r.days), public.note_line(who, r.note),
      public.notes_text(r), public.when_text(r.created_at)),
    r.id, r.person_id, array[r.person_id]);
exception when others then
  insert into public.email_problems (subject, problem) values ('new request ' || p_id, sqlerrm);
end $$;

-- ---------- Making a request: emails the schedulers ----------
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
  perform public.email_new_request(v_id);  -- #6
  return v_id;
end $$;

-- ---------- Deciding a waiting request: emails the requester ----------
create or replace function public.decide_request(p_id uuid, p_approve boolean, p_note text default null)
returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  me uuid := public.my_person_id();
  my_initials text := (select initials from public.people where id = public.my_person_id());
  new_status public.request_status;
  released date[];
  what text;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if not public.can_decide(r) then raise exception 'You can''t decide this request.'; end if;
  -- everyone, not just the requester, so two weekends approved at the same moment can't both take a day
  perform 1 from public.people order by id for no key update;

  if r.status = 'pending' then
    if p_approve then r.days := public.grant_request(r); end if;
    new_status := case when p_approve then 'approved' else 'denied' end;
  elsif r.status = 'withdrawal_pending' then
    if p_approve then released := public.release_request(r); end if;
    new_status := case when p_approve then 'withdrawn' else 'approved' end;
  else
    raise exception 'This request has already been decided.';
  end if;

  update public.requests
     set status = new_status, days = r.days, decided_by = me, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = r.id;

  -- #6: tell the requester right away.
  what := public.kind_text(r.type) || ' request for ' || public.days_text(r.days);
  if r.status = 'pending' then
    perform public.email_person(r.person_id, 'decisions',
      format('Call schedule: %s %s your %s request', my_initials, new_status, public.kind_text(r.type)),
      format('%s %s your %s.%s', my_initials, new_status, what, public.note_line(my_initials, p_note)), r.id, me);
  elsif p_approve then
    perform public.email_person(r.person_id, 'decisions',
      format('Call schedule: %s released your %s request', my_initials, public.kind_text(r.type)),
      format('%s released your %s, as you asked. %s%s', my_initials, what,
        coalesce('These days came off the schedule: ' || public.days_text(released) || '.',
                 'No days came off: each one has passed, is on the finished schedule, was swapped, or was already yours.'),
        public.note_line(my_initials, p_note)), r.id, me);
  else
    perform public.email_person(r.person_id, 'decisions',
      format('Call schedule: %s kept your %s request', my_initials, public.kind_text(r.type)),
      format('%s kept your %s as it is, so those days are still yours.%s', my_initials, what, public.note_line(my_initials, p_note)), r.id, me);
  end if;
  return new_status;
end $$;

-- ---------- Overruling a decision: emails the requester and the scheduler who was overruled ----------
create or replace function public.overrule_request(p_id uuid, p_approve boolean, p_note text default null)
returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.requests;
  me uuid := public.my_person_id();
  my_initials text := (select initials from public.people where id = public.my_person_id());
  who text;
  was_by uuid;
  was_initials text;
  released date[];
  change text;
  new_status public.request_status := case when p_approve then 'approved' else 'denied' end;
begin
  select * into r from public.requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if me is null or not (public.has_role('vacation_scheduler') or public.has_role('admin')) then
    raise exception 'Only PD or an admin can overrule a decision.';
  end if;
  if me = r.person_id then raise exception 'You can''t overrule a decision on your own request.'; end if;
  select initials into who from public.people where id = r.person_id;
  if r.type = 'vacation' and r.status in ('approved', 'withdrawal_pending') then
    raise exception 'Only % can give up an approved vacation.', who;
  end if;
  if not public.has_role('vacation_scheduler') and public.person_has_role(r.decided_by, 'vacation_scheduler') then
    raise exception 'PD made this decision, and PD''s decisions are final.';
  end if;
  if r.status is distinct from (case when p_approve then 'denied' else 'approved' end)::public.request_status then
    raise exception 'This request changed since you opened it. Refresh the page and look again.';
  end if;
  perform 1 from public.people order by id for no key update;
  was_by := r.decided_by;
  select initials into was_initials from public.people where id = was_by;

  if p_approve then
    r.days := public.grant_request(r);  -- refuses days that have passed, and another request on the same days
  else
    released := public.release_request(r);
    if released is null then
      raise exception 'There are no days left to open up. Each one has passed, is on the finished schedule, was swapped, or was already %''s before this request.', who;
    end if;
  end if;

  update public.requests
     set status = new_status, days = r.days, decided_by = me, decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = r.id;

  -- #6: tell the requester what changed and who changed it, and the scheduler whose decision it was.
  change := case when p_approve then 'denied it; now it''s approved'
                 else 'approved it; now it''s denied, and these days came off the schedule: ' || public.days_text(released) end;
  perform public.email_person(r.person_id, 'decisions',
    format('Call schedule: %s changed the decision on your %s request', my_initials, public.kind_text(r.type)),
    format('%s changed the decision on your %s request for %s. %s had %s%s.%s',
      my_initials, public.kind_text(r.type), public.days_text(r.days), coalesce(was_initials, 'It'), change,
      case when p_approve then ', so those days are yours' else '' end, public.note_line(my_initials, p_note)), r.id, me);
  if was_by is distinct from r.person_id then
    perform public.email_person(was_by, 'decisions',
      format('Call schedule: %s overruled your decision on %s''s %s request', my_initials, who, public.kind_text(r.type)),
      format('%s changed your decision on %s''s %s request for %s. You had %s.%s',
        my_initials, who, public.kind_text(r.type), public.days_text(r.days), change, public.note_line(my_initials, p_note)), r.id, me);
  end if;
  return new_status;
end $$;

-- ---------- Asking to withdraw an approved request: emails the schedulers ----------
create or replace function public.withdraw_request(p_id uuid) returns public.request_status
language plpgsql security definer set search_path = '' as $$
declare r public.requests; new_status public.request_status; v_deadline date; who text;
begin
  select * into r from public.requests where id = p_id for update;
  if not found or r.person_id is distinct from public.my_person_id() then raise exception 'Request not found.'; end if;
  if r.status = 'pending' then new_status := 'withdrawn';
  elsif r.status = 'approved' then
    if r.type = 'call' then
      v_deadline := public.days_deadline(r.days);
      if public.today_local() > v_deadline then
        raise exception 'The deadline for this call was %. Arrange a swap instead.', to_char(v_deadline, 'Mon FMDD');
      end if;
      if exists (select 1 from public.assignments where request_id = r.id and person_id = r.person_id and source = 'confirmed')
         and not exists (select 1 from public.assignments where request_id = r.id and person_id = r.person_id and source = 'committed') then
        raise exception 'This call is already on the finished schedule. Arrange a swap instead.';
      end if;
    end if;
    new_status := 'withdrawal_pending';  -- the scheduler must release the days
  else raise exception 'This request can''t be withdrawn.'; end if;
  update public.requests set status = new_status where id = p_id;

  -- #6: a request still waiting just drops off the schedulers' list. An approved one needs one of them.
  if new_status = 'withdrawal_pending' then
    select initials into who from public.people where id = r.person_id;
    perform public.email_schedulers('withdrawals',
      format('Call schedule: %s asks to withdraw an approved %s request', who, public.kind_text(r.type)),
      format('%s asks to withdraw their approved %s request for %s. Release the days to take it off the schedule, or keep it as it is.',
        who, public.kind_text(r.type), public.days_text(r.days)),
      r.id, r.person_id, array[r.person_id]);
  end if;
  return new_status;
end $$;

-- ---------- Swaps ----------
-- "take Tue Mar 2, and give JG Wed Mar 10 in return"
create function public.swap_text(s public.swaps) returns text
language sql stable security definer set search_path = '' as $$
  select 'take ' || public.days_text(s.give_days)
    || case when cardinality(s.take_days) > 0
            then ', and give ' || (select initials from public.people where id = s.from_person) || ' ' || public.days_text(s.take_days) || ' in return'
            else '' end
$$;

create or replace function public.propose_swap(p_to uuid, p_give date[], p_take date[] default '{}', p_note text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare me uuid := public.my_person_id(); v_id uuid; v_past date[]; s public.swaps; who text;
begin
  if me is null then raise exception 'Your sign-in is not linked to a call taker.'; end if;
  if p_to = me then raise exception 'Pick someone else to swap with.'; end if;
  if coalesce(cardinality(p_give), 0) = 0 then raise exception 'Pick at least one of your days.'; end if;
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

  -- #6: the other person
  select initials into who from public.people where id = me;
  perform public.email_person(p_to, 'swaps',
    format('Call schedule: %s asks you to take %s', who, public.days_text(s.give_days)),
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
      format('%s declined the swap you offered: to %s. Nothing changed on the schedule.', to_i, public.swap_text(s)), null, s.to_person);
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
    format('%s confirmed the swap you offered: %s takes %s%s. It''s on the schedule now.', to_i, to_i, public.days_text(s.give_days),
      case when cardinality(s.take_days) > 0 then ', and you take ' || public.days_text(s.take_days) else '' end), null, s.to_person);
  perform public.email_schedulers('others_swaps',
    format('Call schedule: %s and %s swapped', from_i, to_i),
    format('%s and %s swapped: %s takes %s from %s%s. It''s on the schedule now.', from_i, to_i, to_i, public.days_text(s.give_days), from_i,
      case when cardinality(s.take_days) > 0 then format(', and %s takes %s from %s', from_i, public.days_text(s.take_days), to_i) else '' end),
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
    format('%s cancelled the swap they offered you: to %s. Nothing changed on the schedule.',
      (select initials from public.people where id = s.from_person), public.swap_text(s)), null, s.from_person);
end $$;

-- ---------- Accounts ----------
-- New sign-in account: link it if its email is already on a person, otherwise file an account request and tell the
-- schedulers. Never raises, so a sign-up can't fail because of this trigger.
create or replace function public.link_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare a public.account_requests;
begin
  update public.people set auth_user_id = new.id
   where lower(email) = lower(new.email) and auth_user_id is null;
  if not found then
    insert into public.account_requests (auth_user_id, email, initials, full_name)
    values (new.id, new.email,
            nullif(upper(trim(new.raw_user_meta_data->>'initials')), ''),
            nullif(trim(new.raw_user_meta_data->>'full_name'), ''))
    on conflict (auth_user_id) do nothing
    returning * into a;
    if a.id is not null then  -- #6
      perform public.email_schedulers('new_accounts',
        format('Call schedule: new account request from %s', coalesce(a.full_name, a.email)),
        format('%s signed up%s with %s and is waiting for approval. Approve it, or deny it, on the Approvals page.',
          coalesce(a.full_name, 'Someone'), coalesce(' as ' || a.initials, ''), a.email));
    end if;
  end if;
  return new;
exception when others then
  return new;
end $$;

create or replace function public.decide_account(p_id uuid, p_approve boolean, p_initials text default null, p_note text default null)
returns public.account_request_status
language plpgsql security definer set search_path = '' as $$
declare
  r public.account_requests;
  v_initials text;
  p public.people;
begin
  if not public.is_scheduler() then raise exception 'Only PC, PD or an admin can approve accounts.'; end if;
  select * into r from public.account_requests where id = p_id for update;
  if not found then raise exception 'Account request not found.'; end if;
  if r.status <> 'pending' then raise exception 'This account request has already been decided.'; end if;

  if p_approve then
    v_initials := upper(trim(coalesce(nullif(p_initials, ''), r.initials)));
    if v_initials is null or v_initials !~ '^[A-Z]{2,3}$' then
      raise exception 'Initials must be 2 or 3 letters.';
    end if;
    select * into p from public.people where initials = v_initials;
    if found then
      if p.auth_user_id is not null and p.auth_user_id <> r.auth_user_id then
        raise exception '% is already linked to another account.', v_initials;
      end if;
      update public.people
         set auth_user_id = r.auth_user_id, email = r.email, full_name = coalesce(r.full_name, full_name)
       where id = p.id;
    else
      insert into public.people (initials, full_name, email, auth_user_id)
      values (v_initials, r.full_name, r.email, r.auth_user_id)
      returning * into p;
      insert into public.user_roles (person_id, role) values (p.id, 'call_taker');
    end if;
  end if;

  update public.account_requests
     set status = case when p_approve then 'approved' else 'denied' end::public.account_request_status,
         initials = coalesce(v_initials, initials),
         decided_by = public.my_person_id(), decided_at = now(), decision_note = nullif(trim(p_note), '')
   where id = p_id;

  -- #6: a one-off, at the address they signed up with. Nothing is sent when an account request is denied.
  if p_approve then
    perform public.email_person(p.id, null, 'Call schedule: your account is ready',
      format(E'Your Call Schedule account is ready. You''re %s on the schedule.\n\nSign in with %s and the password you chose.',
        v_initials, r.email), null, public.my_person_id());
  end if;
  return case when p_approve then 'approved' else 'denied' end::public.account_request_status;
end $$;

-- ---------- Saving a month: its emails go through the helper ----------
create or replace function public.save_month(p_month date, p_days jsonb) returns jsonb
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
  -- Each email follows that person's "When one of my requests is approved or denied" setting (email_person checks it,
  -- and never emails whoever is saving).
  for r in
    select pp.id, pp.initials,
           string_agg(format('%s (now %s)', to_char(mp.day, 'Dy Mon FMDD'), b.initials), ', ' order by mp.day) as days,
           bool_or(mp.request_id is not null) as from_request,
           bool_or(mp.source = 'committed' and mp.request_id is null) as from_signup
      from pg_temp.month_plan mp join public.people pp on pp.id = mp.now_person join public.people b on b.id = mp.new_person
     where mp.new_person <> mp.now_person
     group by pp.id, pp.initials
  loop
    if public.email_person(r.id, 'decisions', format('Call schedule: a change to your %s call days', m_name),
        format(E'%s changed the %s call schedule, and these days are no longer yours:\n\n%s\n\n%sIf you''d like to talk it over, get in touch with %s.',
          my_initials, m_name, r.days,
          case when r.from_request then E'They came from your approved call request.\n\n'
               when r.from_signup then E'They came from the holiday sign-up.\n\n' else '' end,
          my_initials), null, me) then
      v_emailed := v_emailed || r.initials;
    end if;
  end loop;
  for r in
    select ap.id, ap.initials, string_agg(distinct who.initials, ', ') as whose,
           string_agg(format('%s (%s to %s)', to_char(mp.day, 'Dy Mon FMDD'), who.initials, b.initials), ', ' order by mp.day) as days
      from pg_temp.month_plan mp
      join public.requests q on q.id = mp.request_id
      join public.people ap on ap.id = q.decided_by
      join public.people who on who.id = mp.now_person
      join public.people b on b.id = mp.new_person
     where mp.new_person <> mp.now_person and q.decided_by <> me and q.decided_by <> mp.now_person
     group by ap.id, ap.initials
  loop
    if public.email_person(r.id, 'decisions', format('Call schedule: %s moved days you approved', my_initials),
        format(E'%s changed the %s call schedule and moved days from a call request you approved for %s:\n\n%s',
          my_initials, m_name, r.whose, r.days), null, me) then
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

-- ---------- Email addresses stay private ----------
-- Everyone can still read everything else about people. A person's email and notify are readable only by that person
-- and the schedulers, through contact_details().
revoke select on public.people from authenticated;
grant select (id, initials, full_name, auth_user_id, active_from, active_to, created_at) on public.people to authenticated;

-- Your own email and settings; the schedulers get everyone's.
-- [{person_id, initials, email, notify}, ...]
create function public.contact_details() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('person_id', id, 'initials', initials, 'email', email, 'notify', notify) order by initials), '[]')
    from public.people
   where public.my_person_id() is not null and (id = public.my_person_id() or public.is_scheduler())
$$;

-- The log keeps whole rows, addresses included, so changes to people and account requests are for the schedulers.
drop policy "call takers read" on public.audit_log;
create policy "call takers read" on public.audit_log for select to authenticated
  using (public.my_person_id() is not null and (table_name not in ('people', 'account_requests') or public.is_scheduler()));

-- ---------- Access ----------
-- The email pieces skip every check: nobody using the website can call them.
revoke execute on function public.send_email(text, text, text, jsonb), public.send_email(text, text, text),
  public.email_person(uuid, text, text, text, uuid, uuid), public.email_schedulers(text, text, text, uuid, uuid, uuid[]),
  public.kind_text(public.request_type), public.subject_days(public.request_type, date[]), public.note_line(text, text),
  public.notes_text(public.requests), public.when_text(timestamptz), public.email_new_request(uuid), public.swap_text(public.swaps)
  from public, anon, authenticated, service_role;
revoke execute on function public.contact_details() from public, anon;
grant execute on function public.contact_details() to authenticated;
