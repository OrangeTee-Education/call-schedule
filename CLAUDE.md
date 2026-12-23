# Call Schedule: how we work

README.md has every rule and how the app works. Read the parts your issue touches.
Issue #1 is the roadmap.

## Working with Matt
- Matt is learning development. Explain why, in plain words.
- When you give Matt steps to follow, end each one with a line in italics saying what that step is for.
- One issue at a time, one branch each: `call-schedule-<issue>-<topic>`.
- Plan first: the goal, "done when", and every open question.
  Build only after Matt says "go", then post the plan on the issue.
- In a Claude chat, "go" means post the plan on the issue and stop. Don't build there.
  End with the prompt Matt pastes into Claude Code to build it.
- Ask each question with a specific example (real dates, who has which day), your recommendation,
  and answers to pick from, plus room for free text. In Claude Code, use the question picker. In a Claude chat,
  show a form to tap (a calendar if it's about dates), with an "Anything else to change?" box that goes with
  the Send button.

## Only with Matt's yes, asked each time
- Merging a pull request
- Anything on the live Supabase project (migrations, functions, scheduled jobs, data)
- Turning off the email safety switch
- Turning off or changing the lock on `main`, or merging around it

Matt publishes on Netlify himself.

## Changing a rule or a permission
1. In the plan, list each existing rule it meets, with an example date.
2. The database enforces rules. The JavaScript only shows them.
   Find copies with: `grep -rni "mirror" src supabase`
3. In the same pull request, update the original, its copy, the checks, the README,
   and `src/rules.js` if it's on the Rules page.
4. A copy you touch gets a check comparing it with what it copies. That's usually the database,
   but `src/emailLook.js` copies the `send-email` function.

## Before asking Matt to merge
Every pull request that changes code, without being asked. "Code" is anything but `.md` files,
so the email templates count.
1. Wait for the GitHub checks to pass.
2. Run `/code-review high <PR number>`. If you don't have that command (a Claude chat doesn't),
   ask Matt to run it in Claude Code and paste what it finds. Don't review it by hand instead.
3. Fix clear bugs. If a fix would change a rule or a permission, ask Matt first, with an example.
4. If you changed code, wait for the checks and review again. If a third round is needed, stop and tell Matt.
5. Comment on the pull request: "Code review: <latest commit>", what it found, and what you did about
   each finding. Tell Matt the same in plain words.
6. Mark that commit as reviewed. `main` is locked until its latest commit has this mark:
   `gh api repos/OrangeTee-Education/call-schedule/statuses/<full commit hash> -f state=success -f context=code-review -f description="Reviewed"`

If only `.md` files changed, skip 2 to 5, and set the mark with the description "Documents only".
Never set the mark for any other reason.

## Checks
`npm run test:rules` for rules. `npm run test:browsers` for screens.
