# Call Schedule

A small web app for the department's informal call schedule. Call takers request call days, no-call days and vacation on a shared calendar; PC (call scheduler) and PD (vacation scheduler and final approver) approve them; approved days become commitments, and everyone sees the same live counts.

- **Front end:** Vite + React, hosted on Netlify.
- **Back end:** one Supabase project (`Call Schedule`, ref `lfobqwivmhoqedqspiie`). There is no server of our own: every rule and permission is enforced in Postgres, so the website can't bypass approval.
- **Spec:** the "Call & Leave Request App — Spec" doc.

## How it works

| Piece | Where |
| --- | --- |
| Tables, access rules, workflow functions, counts views | `supabase/migrations/` |
| Calendar | `src/components/CalendarPage.jsx` |
| Day pop-up: placing and closing it, and what's inside (request buttons, your requests, swaps) | `DayPopup.jsx`, `DayPanel.jsx` |
| One of your requests, with its delete / ask-to-withdraw button (pop-up and My requests) | `OwnRequest.jsx` |
| Counts panel and full breakdown | `CountsTable.jsx`, `CountsPage.jsx` |
| Approval queue for PC and PD | `Approvals.jsx` |
| My requests, vacation form, incoming swaps | `MyRequests.jsx` |
| Entering a confirmed month (`Jan 1 (Fri): PD` lines) | `ImportSchedule.jsx` |
| Email preferences | `Settings.jsx` |
| The page that confirm and reset links open | `EmailLink.jsx` |
| Wording of the confirm and reset emails | `supabase/templates/` |
| Sending email | `supabase/functions/send-email/`, called by `public.send_email` in the database |
| Keep the free Supabase project awake | `.github/workflows/keep-alive.yml` |

Rules the database applies:

- **Weekend package.** A call request on any Fri/Sat/Sun covers Fri–Sun plus the Monday before and the Thursday after. Holiday variations: a Monday holiday adds the Monday and drops the Monday before; Thanksgiving covers the Monday before, Thursday, Fri–Sun and the next Thursday; a Thursday-only holiday (Veterans Day) isn't added to the weekend before it. A no-call request on a weekend covers just the block.
- **Deadline.** Call and no-call requests for a month close on the 15th of the month before (`settings.request_deadline_day`). After that, changes are swaps.
- **No duplicates.** You can't request call or no call on a day you already have an active request for; take the first one back, then ask again. An exact repeat of your own vacation request is refused too, but a vacation can be extended with overlapping dates.
- **Taking a request back.** Deleting a pending request works any time. Approved days need the scheduler to release them. Approved *call* can't be withdrawn once the deadline for its first day has passed; offer a swap instead. Nothing is erased: the request stays on record as Withdrawn.
- **Routing.** Call and no-call requests go to PC, vacation to PD. A scheduler's own request goes to the other one. PD can also decide call requests. Nobody approves their own request.
- **Vacation blackout.** Each full Mon–Fri week off also blocks the Fri–Sun before it and the Sat–Sun after it, including the weekends between back-to-back weeks.
- **Swaps.** Any days, including one day out of a weekend; both people confirm; logged in `swaps` and the audit log.
- **Counts.** Weekdays are non-holiday Mon–Thu days. Weekends are Fri–Sun blocks, each day worth 1/3, so a split block is shared by days worked; a block crossing into the next year doesn't count (Fri Dec 31, 2027). A Monday holiday earns a holiday credit only; a Friday holiday earns a holiday credit and its weekend share. *Actual* = confirmed days; *anticipated* = confirmed plus approved commitments.

## Accounts

People create their own accounts on the sign-in page (name, initials, email, password). That files an **account request**; PC, PD or an admin approves it on the Approvals page. Approving links the account to existing initials (so JG keeps JG's commitments) or adds a new call taker. Until then the account sees only a "waiting for approval" screen: every table is readable only by accounts linked to a call taker.

If an email is already on someone's row in `people`, signing up with that email links straight away with no approval step.

**Getting started:** someone has to approve the first account. Sign up, then approve yourself and make yourself an admin in the SQL editor:

```sql
-- replace you@example.com and XX with your email and initials
update public.people set email = 'you@example.com',
  auth_user_id = (select id from auth.users where email = 'you@example.com') where initials = 'XX';
update public.account_requests set status = 'approved', decided_at = now() where email = 'you@example.com';
insert into public.user_roles (person_id, role) select id, 'admin' from public.people where initials = 'XX';
```

Supabase settings (Authentication):
- **Sign In / Providers:** keep **Allow new users to sign up** on. Keep **Confirm email** on too, so nobody signs up with a mistyped address or someone else's.
- **URL Configuration:** set **Site URL** to the app's address so password-reset (and confirmation) links come back to it.

"Emails" below covers how these messages are sent.

Forgotten passwords: "Forgot password?" on the sign-in page emails a reset link. An admin can also set a new password under **Authentication → Users**.

## Emails

Everything goes out through [Resend](https://resend.com) as `Anesthesia Schedule <anesthesia-schedule@mail.orangeteelabs.com>`. The address only sends. Its DNS records are in Netlify, all under `mail.orangeteelabs.com`, separate from the Google Workspace records. Leave click and open tracking off in Resend, because tracking rewrites links.

**Sign-up and password emails** are sent by Supabase itself, through Resend (**Authentication → Emails → SMTP Settings**). The wording lives in `supabase/templates/`; Supabase doesn't read those files, so after changing one, paste it into **Authentication → Emails**:

| Supabase template | Subject | File |
| --- | --- | --- |
| Confirm sign up | Confirm your email for the Call Schedule | `confirm-signup.html` |
| Reset password | Reset your Call Schedule password | `reset-password.html` |

Their links open a page in the app with a button, and only the button uses up the one-time link. Some workplace email scanners open every link first, which would otherwise leave the reader with an expired one.

**Everything else** goes through the `send-email` Edge Function. In the database, `select public.send_email('someone@example.com', 'Subject', 'Message');` queues one email. Nobody using the website can call it, and the function refuses any call without the secret that the database made for itself.
- Deploy the function with `verify_jwt` off; it does its own check.
- It needs one Edge Function secret, `RESEND_API_KEY`: a Resend key with **Sending access** only, limited to `mail.orangeteelabs.com`.
- To see what happened to an email, look at **Emails** in Resend, or the function's logs in Supabase.

## Staying up to date

The app looks for other people's changes once a minute while it's on screen, and right away when you come back to it (`CHECK_EVERY` in `src/App.jsx`). It stops while the tab is hidden, so a forgotten tab doesn't use up the free Supabase plan.

## Running it locally

```bash
cp .env.example .env
npm install
npm run dev
```

The two values in `.env.example` are public (they ship to every browser). Netlify has the same two as environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`).

## Testing

The tests check the app against the rules, using made-up people and a private copy of the database in your computer's memory. They never touch the live calendar. They need Node and either Chrome or Edge.

```bash
npm install        # the app itself, if you haven't already
cd tests
npm install        # the test tools, first time only
npm test
```

| Command (in `tests`) | What it does |
| --- | --- |
| `npm run rules` | Acts as each person and checks the database rules: packages, the deadline, approvals, blocked weekends, swaps, counts and permissions |
| `npm run screens` | Opens the app in a hidden browser and clicks through it. Screenshots go in `tests/screenshots` |
| `npm test` | Both |

How to read the results:
- **PASS** and **FAIL** mean what they say. A FAIL means something that should work doesn't.
- **KNOWN #22** is a bug that already has an issue, so it doesn't count as a failure.
- **FIXED #22** means that bug is gone. In the same pull request as the fix, delete the issue number at the end of that check, so it fails if the bug ever comes back.

Run the tests before opening a pull request, and add a check for anything new. They pick up new files in `supabase/migrations/` by themselves. They don't cover Supabase's own parts: real passwords, the confirmation and reset emails, and whether the live database has every migration.

## Deploying

The Netlify site `orangeteelabs-call-schedule` is linked to this repo and builds from `main`. Its builds are normally **stopped**, so merging a pull request doesn't change the live site. To publish what's on `main`:

1. In Netlify, go to **Project configuration → Developer settings → Build settings → Configure**, set **Build status** to **Active builds** and save.
2. On the **Deploys** page, trigger a deploy and wait until it says **Published**.
3. Set **Build status** back to **Stopped builds**.

## Hosting under a path instead of a subdomain

The app is built for its own address (e.g. `call.orangeteelabs.com`). To serve it at `orangeteelabs.com/call-schedule/` instead, build with `VITE_BASE=/call-schedule/` and add a proxy rule to the site that owns `orangeteelabs.com`:

```toml
[[redirects]]
  from = "/call-schedule/*"
  to = "https://<this-site>.netlify.app/:splat"
  status = 200
```

## Not built yet

- Emails about requests and decisions (#6) and the monthly reminders (#7). Sending works and preferences are saved, but nothing triggers these yet.
- Schedule optimizer (Phase 4) and the admin fairness-statistics view.
