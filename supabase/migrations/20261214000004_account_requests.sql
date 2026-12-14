-- Self sign-up with scheduler approval.
-- Anyone can create an account (email, password, initials, name). That creates an account request;
-- PC, PD or an admin approves it, which links the account to existing initials or adds a new call taker.
-- Until then the account can see nothing but its own request.

create type public.account_request_status as enum ('pending', 'approved', 'denied');

create table public.account_requests (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users (id) on delete cascade,
  email text not null,
  initials text,            -- as typed; validated when approved
  full_name text,
  status public.account_request_status not null default 'pending',
  created_at timestamptz not null default now(),
  decided_by uuid references public.people (id),
  decided_at timestamptz,
  decision_note text
);
alter table public.account_requests enable row level security;

create function public.is_scheduler() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.has_role('call_scheduler') or public.has_role('vacation_scheduler') or public.has_role('admin')
$$;

create policy "schedulers read account requests" on public.account_requests
  for select to authenticated using (public.is_scheduler());

-- New sign-in account: link it if its email is already on a person, otherwise file an account request.
-- Never raises, so a sign-up can't fail because of this trigger.
create or replace function public.link_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.people set auth_user_id = new.id
   where lower(email) = lower(new.email) and auth_user_id is null;
  if not found then
    insert into public.account_requests (auth_user_id, email, initials, full_name)
    values (new.id, new.email,
            nullif(upper(trim(new.raw_user_meta_data->>'initials')), ''),
            nullif(trim(new.raw_user_meta_data->>'full_name'), ''))
    on conflict (auth_user_id) do nothing;
  end if;
  return new;
exception when others then
  return new;
end $$;

-- The signed-in user's own account request (for the "waiting for approval" screen).
create function public.my_account_request() returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(r) - 'auth_user_id' from public.account_requests r where r.auth_user_id = auth.uid()
$$;

create function public.decide_account(p_id uuid, p_approve boolean, p_initials text default null, p_note text default null)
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
  return case when p_approve then 'approved' else 'denied' end::public.account_request_status;
end $$;

create trigger audit after insert or update or delete on public.account_requests
  for each row execute function public.audit_row();

-- Only accounts linked to a call taker can read the schedule.
do $$
declare t text;
begin
  foreach t in array array['people','user_roles','holidays','settings','requests','swaps','assignments','unavailable_days','audit_log'] loop
    execute format('drop policy "signed-in users read" on public.%I', t);
    execute format('create policy "call takers read" on public.%I for select to authenticated using (public.my_person_id() is not null)', t);
  end loop;
end $$;

revoke all on public.account_requests from anon;
revoke execute on function public.is_scheduler(), public.my_account_request(),
  public.decide_account(uuid, boolean, text, text) from public, anon;
grant execute on function public.is_scheduler(), public.my_account_request(),
  public.decide_account(uuid, boolean, text, text) to authenticated;
revoke execute on function public.link_auth_user() from public, anon, authenticated;
