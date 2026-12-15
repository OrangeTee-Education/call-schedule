-- Issue #5: let the database send email, through the send-email Edge Function and Resend.
-- Nothing calls public.send_email yet. Issues #6 and #7 will, from triggers and a daily job.

create extension if not exists pg_net with schema extensions;

-- A random secret that proves a call to the function came from this database.
-- It is made here and stays in the Vault, so no one has to see or copy it.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'send_email_secret') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'send_email_secret', 'Proves a send-email call came from the database');
  end if;
end $$;

-- The function asks this whether the secret it was given is the right one.
create function public.check_send_email_secret(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'send_email_secret' and decrypted_secret = p_secret)
$$;

-- Queue one email. It goes out just after the transaction commits, so a change that is rolled back sends nothing.
-- Returns the pg_net request id; the outcome shows in net._http_response for a few hours, and in Resend's Emails page.
create function public.send_email(p_to text, p_subject text, p_text text) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://lfobqwivmhoqedqspiie.supabase.co/functions/v1/send-email',
    body := jsonb_build_object('to', p_to, 'subject', p_subject, 'text', p_text),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-send-email-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'send_email_secret')),
    timeout_milliseconds := 15000)
$$;

-- Nobody using the website can call either one.
revoke execute on function public.check_send_email_secret(text), public.send_email(text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.check_send_email_secret(text) to service_role;
