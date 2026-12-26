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

## Changing a screen
In the same pull request, update that screen's steps on the How to page. They're in `src/howTo.js`, and the checks follow them.
A renamed button makes a check fail. A new or changed step may not, so read the whole task again.
Then run `npm run pictures`, which retakes the page's pictures, and look at each one that changed. No check sees a new color or layout.

## Before asking Matt to merge
1. Wait for the GitHub checks to pass.
2. Tell Matt in plain words what changed and that it's ready.

Matt does the code review himself, when he wants one. Don't hold up a merge for it, and don't ask him to install
anything for it. If he shares what a review found, fix clear bugs. If a fix would change a rule or a permission,
ask him first, with an example.

## Checks
`npm run test:rules` for rules. `npm run test:browsers` for screens.
