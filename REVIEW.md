# What a code review checks here

`/code-review` reads this file from `main`. Report a break of any of these as a bug, never as a minor issue:

- **Copies match.** Each JavaScript copy of a rule still does what its original does
  (`grep -rni "mirror" src supabase` finds them), and a copy this pull request touches has a check comparing the two.
- **Nobody decides their own request,** schedulers and admins included.
- **A day that has passed doesn't change.** The one way around it is the SQL editor fix in the README.
