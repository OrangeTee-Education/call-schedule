-- #8 Notes are for the person and the schedulers (Matt, Dec 24, 2026).
--
-- A note can say why someone needs time off. The screen never showed one to the other call takers, but the database gave
-- it to anyone signed in. A note on a request, and on its decision, is now for the person and the schedulers. A note on a
-- swap is for its two people and the schedulers. They come from visible_notes() (20261224000002_history.sql).
--
-- Apply this right AFTER the site is published: the site before #8 asks for every column, so it couldn't load.
--
-- From here on, a new column on requests or swaps has to be granted too, or the app can't read it.

revoke select on public.requests, public.swaps from authenticated;
grant select (id, person_id, type, days, status, approver_role, created_at, decided_by, decided_at,
              taken_back_by, taken_back_at, put_back_by) on public.requests to authenticated;
grant select (id, from_person, to_person, give_days, take_days, status, created_at, responded_at, acknowledged_at) on public.swaps to authenticated;
