// What the How to page says (#88): 15 tasks, each with its steps. They're written here once. The page, "First time here?" on
// the sign-in page, the pictures and the checks in tests/app.test.js all read them from here, and the checks follow every
// task on a computer and a phone. Change a screen: change its steps here too, in the same pull request.
//
// A step is one short line to do, `say`, with at most a line under it, `also`, and a picture. `alt` says what the picture
// shows, for someone who can't see it, on a computer and a phone alike. The pictures are in public/how-to, taken by
// `npm run pictures`. A check fails if the names in a step aren't the ones that were there when its picture was taken.
//
// **Two stars** go around words exactly as they are on the screen: a button, a heading, a choice. The checks look for every
// one of them, so a button that was renamed or taken out makes a check fail.
// {Curly brackets} in there go around the part that changes with the day, the person or the count. The page shows what's in
// them as an example, and a check puts its own in. Empty ones, {}, mean that more words follow: **Send{}** is "Send 5 days".
// A tip that starts with "On a phone" is followed only on a phone.
//
// The rest of a task is under "Good to know": `tips`, an `example`, `more` (`ask` is a question in front of it), and `why`:
// rules on the Rules page, by their id in src/rules.js. AA, BB and CC are made up.
export const PHONE_NOTE = 'On a phone, the pages are under Menu.'

export const SECTIONS = [
  { name: 'For everyone', tasks: [
    { id: 'sign-in', title: 'Sign in the first time',
      steps: [
        { say: 'Click **Create an account**.', also: "It's on the sign-in page, at call.orangeteelabs.com.",
          alt: 'The sign-in page, with Create an account under the Sign in button.' },
        { say: 'Fill in the form, then click **Create account**.', also: 'Use the initials you go by on the schedule, and a password of at least 8 characters.',
          alt: 'The form, filled in with a name, initials, an email and a password.' },
        { say: 'Click the link in our email, then **Confirm my email**.', also: "The email is from Anesthesia Schedule. Check spam too.",
          alt: 'The page the link opens, with one button: Confirm my email.' },
        { say: 'Wait for a scheduler to approve your account.', also: 'The schedule then opens by itself.',
          alt: 'A page saying the account is waiting for a scheduler to approve it.' },
      ],
      more: [
        { ask: 'Forgot your password later?', text: 'Click **Forgot password?** on the sign-in page.' },
        { ask: 'Want to look around first?', text: 'Click **Try the demo** on the sign-in page. Nothing in it is real, and it needs no account.' },
      ] },

    { id: 'call', title: 'Ask for call or no call',
      steps: [
        { say: 'Click the day.', also: 'Use **‹** and **›** to change months.',
          alt: 'The Calendar at May 2027, with Fri May 14 and the arrow for the next month circled.' },
        { say: 'Read which days your request covers.', also: 'A weekend brings other days with it.',
          alt: 'The day, Friday, May 14. It says a call request covers Mon May 10, Fri May 14 – Sun May 16 and Thu May 20.' },
        { say: 'Click **Request call** or **Request no call**.', also: 'Add a note first if you want one.',
          alt: 'The two buttons, under the box for a note.' },
        { say: 'It shows in red until a scheduler decides.', also: 'Then green for call, or purple for no call. A denied request leaves the calendar.',
          alt: "The Calendar, with AA's call request in red on all five days." },
      ],
      example: 'AA clicks Fri May 14, 2027. **Request call** covers Mon May 10, Fri May 14 – Sun May 16 and Thu May 20. **Request no call** covers just Fri May 14 – Sun May 16. The last day to ask is Thu Apr 15.',
      more: [{ ask: "No Request call button, or can't click it?", text: 'Someone already has a day it would cover, you already have a request there, or requests have closed. The day says which. If someone has the day, swap with them.' }],
      why: ['weekend', 'deadline'] },

    { id: 'vacation', title: 'Ask for vacation',
      steps: [
        { say: 'Click the first day you want off, then **Request vacation**.', also: 'That day is now picked.',
          alt: 'The day, Monday, June 7, with the Request vacation button.' },
        { say: 'Click each other day you want off.', also: 'Click a day again to take it out.',
          alt: 'The Calendar, with Mon Jun 7 to Fri Jun 11 picked.' },
        { say: 'Check the days on the card.', also: "It also says which weekend days you'd be kept off call.",
          alt: 'The card, listing Mon Jun 7 – Fri Jun 11 and the weekend days kept off call.' },
        { say: 'Click **Send{}**.', also: 'The button says how many days, such as **Send {5 days}**.',
          alt: 'The card, with the button Send 5 days.' },
        { say: 'The days show in red until a scheduler decides, then blue.',
          alt: "The Calendar, with AA's vacation in red on all five days." },
      ],
      example: 'AA wants Mon Jun 7 – Fri Jun 11, 2027 off. AA clicks Mon Jun 7 and **Request vacation**, then the other four days, then **Send {5 days}**.',
      more: [
        { ask: 'Adding days to a vacation you already asked for?', text: 'Click one of its days. The button says **Add vacation days**.' },
        { ask: 'Already on call one of those days?', text: 'Swap that call, or ask to withdraw it, first.' },
      ],
      why: ['any-time', 'weekends-off', 'call-first'] },

    { id: 'change', title: 'Change your mind',
      steps: [
        { say: 'Find the request on My requests, or click its day.', also: 'What to click next depends on where it stands.',
          alt: 'My requests, with a request still waiting, an approved call and an approved vacation.' },
        { say: 'Still waiting? Click **Delete request**.', also: "It's gone right away.",
          alt: 'A waiting request, with the button Delete request.' },
        { say: 'Approved call or no call? Click **Ask to withdraw**.', also: 'A scheduler has to release the days.',
          alt: 'A day with approved call, and the button Ask to withdraw.' },
        { say: 'Approved vacation? Click **Give back {Fri Jun 11}** or **Give back all {5} days**.', also: 'You stay off until a scheduler releases them.',
          alt: 'A vacation day, with a button to give back that day and one to give back all five.' },
        { say: "If it asks whether you're sure, read the days, then click the red button.", also: '**Keep it** changes nothing.',
          alt: 'The question Give back Mon Jun 7 – Fri Jun 11?, with a red button and Keep it.' },
      ],
      tips: [
        'It asks for any vacation you give back, and for any request that covers more than one day.',
        'To give back just one day of a longer vacation, click that day on the Calendar.',
        "Approved call can be withdrawn until requests close, unless it's already on a finished schedule. After that, swap it.",
      ],
      example: 'AA clicks **Give back all {5} days**, then **Give back {5 days}**.',
      why: ['give-back', 'swap'] },

    { id: 'give', title: 'Give away or trade a day',
      steps: [
        { say: 'Click your day. Under **Swap this call**, choose who to swap with.',
          alt: "One of AA's days on call, with BB chosen under Swap this call." },
        { say: 'Choose just this day, or all of that package.', also: "You're only asked if you have other days in it.",
          alt: "The choice between just Sat May 15 and all of AA's days in that weekend." },
        { say: "Choose **Give {it} away** or **Trade for one of {BB}'s days**.", also: "For a trade, tick the days you'd take.",
          alt: 'The two choices, to give it away or to trade.' },
        { say: 'Click **Ask {BB} to take {it}** or **Offer {BB} this trade**.', also: 'The button follows what you chose.',
          alt: 'The button Ask BB to take it.' },
        { say: 'Nothing changes until BB confirms.', also: 'My requests shows where it stands.',
          alt: "My requests, with a line for Sat May 15 that's waiting for BB." },
      ],
      example: 'AA has the weekend of Fri May 14, 2027 and gives BB just Sat May 15. AA keeps the other days.',
      more: [{ ask: 'Made an offer by mistake?', text: 'Click **Cancel** on its line on My requests.' }],
      why: ['swap'] },

    { id: 'get', title: 'Get a day someone else has',
      steps: [
        { say: 'Click their day. Look under **Swap with {BB}**.',
          alt: "One of BB's days on call, with Swap with BB." },
        { say: 'Choose just this day, or all of that package.', also: "You're only asked if BB has other days in it.",
          alt: "The choice between just Sat May 15 and all of BB's days in that weekend." },
        { say: 'Choose **Just ask for {it}** or **Trade: offer one of my days in return**.', also: 'For a trade, tick the days BB would take.',
          alt: 'The two choices, to just ask for it or to trade.' },
        { say: 'Click **Ask {BB} for {it}** or **Offer {BB} this trade**.', also: 'Nothing changes until BB confirms.',
          alt: 'The button Ask BB for it.' },
      ],
      why: ['swap'] },

    { id: 'answer', title: 'Answer a swap offer',
      steps: [
        { say: 'Open My requests.', also: "The number next to it means there's something to look at.",
          alt: 'The menu, with a number next to My requests.' },
        { say: 'Click **Show on calendar**.', also: "It's on the line waiting for you.",
          alt: 'My requests, with an offer from BB that says Waiting for you.' },
        { say: 'Read who takes what, and any warning.',
          alt: "BB's offer on its day, saying who would take which day." },
        { say: 'Click **Confirm swap** (or **Confirm trade**) or **Decline**.',
          alt: 'The offer, with the buttons Confirm swap and Decline.' },
      ],
      more: [{ ask: 'Off that day?', text: "The button says **Give up {Sat May 15} and confirm** instead. You'd be on call that day, and the rest of your time off stays." }],
      why: ['swap'] },

    { id: 'follow', title: 'See what happened to a request',
      steps: [
        { say: 'Open My requests.', also: '**Current** lists everything still open, soonest first.',
          alt: 'My requests, with the requests still open under Current.' },
        { say: 'Read the line.', also: "It shows every step with its date and time, and who it's waiting for.",
          alt: 'One line: AA asked for call on Wed May 26, and a scheduler denied it.' },
        { say: 'If it asks you to, click **Acknowledge**.', also: 'Then it moves to History.',
          alt: 'The same line, with the button Acknowledge.' },
        { say: 'Click **History** to see the settled ones.', also: "It's at the bottom of My requests.",
          alt: 'History on My requests, open, with the settled request in it.' },
      ],
      more: [{ ask: 'Want to know about a day, not a request?', text: "Click the day on the Calendar, then **History of this day**. For everyone's requests, open the History page from the menu." }] },

    { id: 'phone', title: "Put your days on your phone's calendar",
      steps: [
        { say: 'Open Settings and find **Calendar on your phone**.',
          alt: 'Settings, at Calendar on your phone.' },
        { say: 'Click **Make my link**, then **Copy**.',
          alt: 'The new link, with the button Copy next to it.' },
        { say: 'Open **Add it to iPhone**, **Add it to Google Calendar** or **Add it to Outlook**.', also: 'Follow the steps there.',
          alt: 'The three lines under the link, with the steps for iPhone open.' },
      ],
      tips: [
        'Keep the link to yourself. Anyone who has it can see your days.',
        'Changes can take a day or more to show, so for the next two days trust the Call Schedule.',
      ] },

    { id: 'emails', title: 'Choose which emails you get',
      steps: [
        { say: 'Open Settings and find **Email notifications**.',
          alt: 'Settings, at Email notifications.' },
        { say: "Untick any email you don't want.", also: 'It saves by itself.',
          alt: "The list of emails, with Swaps I'm part of unticked." },
        { say: 'Under **Replies**, choose whether people can reply to emails you cause.',
          alt: 'Replies, with its one box to tick.' },
      ] },
  ] },

  { name: 'For schedulers', tasks: [
    { id: 'decide', title: 'Approve or deny a request',
      steps: [
        { say: 'Open Approvals and click **Show on calendar**.', also: "Or click the request's red tag on the Calendar.",
          alt: 'Approvals, with two requests waiting, each with Show on calendar.' },
        { say: 'Read what it says before you decide.', also: "Who asked first, any rule it goes against, and the person's counts before and after.",
          alt: "AA's call request on its day, with whether it fits the rules and AA's counts." },
        { say: 'Click **Approve** or **Deny**.', also: 'Add a note first if you want one.',
          alt: 'The buttons Approve and Deny, under the box for a note.' },
        { say: 'Click **Next{}** for the next one, or **Done**.',
          alt: 'The answer, Approved, with a button for the next request and Done.' },
      ],
      tips: [
        'For a request to withdraw or give back days, the buttons are **Release days** and **Keep as is**.',
        "You can't decide your own request. Another scheduler does.",
        "Some schedulers can also change a decision that's already made. If you can, the day shows **Take back approval** or **Approve after all**. Read what changes, then confirm. The chair's decision is final, so if the chair decided it, only the chair sees those buttons.",
        'An approved vacation is different: see "Take back or put back a vacation day".',
      ],
      example: "AA's call for Wed May 26, 2027 was denied. **Approve after all**, then **Approve**, puts AA on call that day.",
      why: ['who-decides'] },

    { id: 'build', title: 'Build a month and save it',
      steps: [
        { say: 'Go to the month and click **Build {February}**.', also: 'The button names the month.',
          alt: 'The Calendar at February 2027, with the button Build February.' },
        { say: 'Decide any requests waiting in that month.', also: "The month can't be saved until you do.",
          alt: 'While building, a request from CC to decide before saving.' },
        { say: 'Click a day, then the person to put on it.', also: 'A weekend fills the whole package unless you choose just that day.',
          alt: 'A Friday, with the people who can be picked and the counts each would have.' },
        { say: 'Keep going until every day is filled.', also: 'The counts change with each pick.',
          alt: 'The month with every day filled, and the count of filled days.' },
        { say: 'Click **Save {February}**, then **Save and show everyone**.',
          alt: 'The question before saving, with the button Save and show everyone.' },
      ],
      tips: [
        "Only you can see the draft. It's kept as you go, so you can click **Stop building** and come back with **Continue building {February}**.",
        "A grayed-out name says why that person can't be picked.",
        '**Undo** takes back your last pick.',
        'On a phone, the buttons are at the bottom, **Save** is just **Save**, and **Stop building** is under **More**.',
      ],
      why: ['weekend', 'post-call', 'fills'] },

    { id: 'change-month', title: 'Change a month after saving it',
      steps: [
        { say: 'Go to the month and click **Change {February}**.', also: 'The button names the month.',
          alt: 'The Calendar at a saved February 2027, with the button Change February.' },
        { say: 'Click the day.', also: "If it's part of a package, choose the whole package or just that day.",
          alt: 'Saturday, February 6, with the choice between the whole package and just that day.' },
        { say: 'Click the person to put on it.',
          alt: 'The people who can be picked for that day.' },
        { say: 'Click **Save {February}**, then **Save and show everyone**.', also: 'It first lists who loses which days. Each of them gets an email.',
          alt: 'The question before saving, saying who loses Sat Feb 6 and to whom.' },
      ],
      tips: ['On a phone, **Save {February}** is just **Save**.'],
      more: [{ text: "Days that have passed and days from a swap can't be changed." }] },

    { id: 'take-back', title: 'Take back or put back a vacation day',
      steps: [
        { say: "Click a day of the person's vacation.",
          alt: "The Calendar, with AA's vacation in blue from Mon Jun 7 to Fri Jun 11." },
        { say: 'Click **Take back vacation days** and tick the days.',
          alt: "AA's vacation days in a list, with Fri Jun 11 ticked." },
        { say: 'Read what else opens up.', also: 'Such as the weekend next to it. Add a note if you want one.',
          alt: 'What opens up: the weekend that the vacation blocks now.' },
        { say: 'Click **Take back{}**.', also: 'It happens right away, and the person gets an email.',
          alt: 'The button Take back Fri Jun 11.' },
      ],
      more: [{ text: 'To undo it, click the same day, then **Put back vacation days**, tick the days, and click **Put back{}**. If the chair took the day back, only the chair can put it back.' }],
      why: ['approved', 'who-decides'] },

    { id: 'account', title: 'Approve a new account',
      steps: [
        { say: 'Open Approvals and find **New account{}**.',
          alt: 'Approvals, with a new account waiting.' },
        { say: 'Check the initials.', also: 'It says whether they link to someone already on the schedule or add a new call taker.',
          alt: 'The initials on the new account, and what approving it does.' },
        { say: 'Click **Approve** or **Deny**.',
          alt: 'The buttons Approve and Deny on the new account.' },
      ] },
  ] },
]

// Every task with its number, 1 to 15, in the order of the page.
export const TASKS = SECTIONS.flatMap((s) => s.tasks).map((t, i) => ({ ...t, n: i + 1 }))
export const FIRST_TIME = TASKS[0] // the one people can read before they sign in

// Each step has a picture for a computer and one for a phone, in public/how-to. `step` counts from 1.
export const SCREENS = ['computer', 'phone']
export const pictureOf = (id, step, screen) => `how-to/${id}-${step}-${screen}.webp`

// A sentence in pieces, for the page: [{ text, bold }].
export const pieces = (text) => text.split('**').map((t, i) => ({ text: i % 2 ? t.replace(/[{}]/g, '') : t, bold: i % 2 === 1 })).filter((p) => p.text)

// For the checks and the pictures: everything a step says, and the words from the screen in a sentence, with their brackets.
export const saidIn = (step) => [step.say, step.also].filter(Boolean)
export const namesIn = (text) => text.split('**').filter((_, i) => i % 2)
