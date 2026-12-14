# Call Schedule

A small web app for the department's informal call schedule. Call takers request call days, no-call days and vacation on a shared calendar; PC (call scheduler) and PD (vacation scheduler and final approver) approve them; approved days become commitments, and everyone sees the same live counts.

- **Front end:** Vite + React, hosted on Netlify.
- **Back end:** one Supabase project (`Call Schedule`, ref `lfobqwivmhoqedqspiie`). There is no server of our own: every rule and permission is enforced in Postgres, so the website can't bypass approval.
- **Spec:** the "Call & Leave Request App — Spec" doc.

## How it works

| Piece | Where |
| --- | --- |
| Tables, access rules, workflow functions, counts views | `supabase/migrations/` |
| Calendar, day panel, request buttons, swaps | `src/components/CalendarPage.jsx`, `DayPanel.jsx` |
| Counts panel and full breakdown | `CountsTable.jsx`, `CountsPage.jsx` |
| Approval queue for PC and PD | `Approvals.jsx` |
| My requests, vacation form, incoming swaps | `MyRequests.jsx` |
| Entering a confirmed month (`Jan 1 (Fri): PD` lines) | `ImportSchedule.jsx` |
| Email preferences | `Settings.jsx` |
| Keep the free Supabase project awake | `.github/workflows/keep-alive.yml` |

Rules the database applies:

- **Weekend package.** A call request on any Fri/Sat/Sun covers Fri–Sun plus the Monday before and the Thursday after. Holiday variations: a Monday holiday adds the Monday and drops the Monday before; Thanksgiving covers the Monday before, Thursday, Fri–Sun and the next Thursday; a Thursday-only holiday (Veterans Day) isn't added to the weekend before it. A no-call request on a weekend covers just the block.
- **Deadline.** Call and no-call requests for a month close on the 15th of the month before (`settings.request_deadline_day`). After that, changes are swaps.
- **Routing.** Call and no-call requests go to PC, vacation to PD. A scheduler's own request goes to the other one. PD can also decide call requests. Nobody approves their own request.
- **Vacation blackout.** Each full Mon–Fri week off also blocks the Fri–Sun before it and the Sat–Sun after it, including the weekends between back-to-back weeks.
- **Swaps.** Any days, including one day out of a weekend; both people confirm; logged in `swaps` and the audit log.
- **Counts.** Weekdays are non-holiday Mon–Thu days. Weekends are Fri–Sun blocks, each day worth 1/3, so a split block is shared by days worked; a block crossing into the next year doesn't count (Fri Dec 31, 2027). A Monday holiday earns a holiday credit only; a Friday holiday earns a holiday credit and its weekend share. *Actual* = confirmed days; *anticipated* = confirmed plus approved commitments.

## Adding people's accounts

1. Supabase dashboard → **Authentication → Users → Add user → Create new user**. Enter their email and a password, and tick **Auto Confirm User**.
2. Put the same email on their row in `people` (Table editor, or SQL below). The account links itself to their initials.

```sql
update public.people set email = 'name@example.com' where initials = 'JG';
-- make someone an admin (can enter confirmed months and edit any record):
insert into public.user_roles (person_id, role) select id, 'admin' from public.people where initials = 'MW';
```

Also in **Authentication → Sign In / Providers**, turn off **Allow new users to sign up** so only accounts you create can sign in, and turn off **Confirm email** if you want to skip confirmation emails. To reset a forgotten password, open the user in **Authentication → Users** and set a new one.

## Running it locally

```bash
cp .env.example .env
npm install
npm run dev
```

The two values in `.env.example` are public (they ship to every browser). Netlify needs the same two as environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`).

## Hosting under a path instead of a subdomain

The app is built for its own address (e.g. `call.orangeteelabs.com`). To serve it at `orangeteelabs.com/call-schedule/` instead, build with `VITE_BASE=/call-schedule/` and add a proxy rule to the site that owns `orangeteelabs.com`:

```toml
[[redirects]]
  from = "/call-schedule/*"
  to = "https://<this-site>.netlify.app/:splat"
  status = 200
```

## Not built yet

- Email notifications (Resend + a Supabase Edge Function); preferences are already saved.
- Schedule optimizer (Phase 4) and the admin fairness-statistics view.
