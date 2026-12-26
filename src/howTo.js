// What the How to page says (#88): 15 tasks, each with its steps. They're written here once. The page, "First time here?" on
// the sign-in page and the checks in tests/app.test.js all read them from here, and the checks follow every task on a
// computer and a phone. Change a screen: change its steps here too, in the same pull request.
//
// **Two stars** go around words exactly as they are on the screen: a button, a heading, a choice. The checks look for every
// one of them, so a button that was renamed or taken out makes a check fail.
// {Curly brackets} in there go around the part that changes with the day, the person or the count. The page shows what's in
// them as an example, and a check puts its own in. Empty ones, {}, mean that more words follow: **Send{}** is "Send 5 days".
// A tip that starts with "On a phone" is followed only on a phone.
//
// Each task can also have `tips`, an `example`, `more` (`ask` is a question in front of it), a `table` after one of its
// steps, and `why`: rules on the Rules page, by their id in src/rules.js. AA, BB and CC are made up.
export const PHONE_NOTE = 'On a phone, the pages are under Menu.'

export const SECTIONS = [
  { name: 'For everyone', tasks: [
    { id: 'sign-in', title: 'Sign in the first time',
      steps: [
        'Go to call.orangeteelabs.com and click **Create an account**.',
        'Fill in your name, the initials you go by on the schedule, your email, and a password of at least 8 characters. Click **Create account**.',
        'Open the email from Anesthesia Schedule (check spam too). Click its link, then **Confirm my email**.',
        'Wait for a scheduler to approve your account. The schedule then opens by itself.',
      ],
      more: [{ ask: 'Forgot your password later?', text: 'Click **Forgot password?** on the sign-in page.' }] },

    { id: 'call', title: 'Ask for call or no call',
      steps: [
        'On the Calendar, click the day. Use **‹** and **›** to change months.',
        'Read which days your request covers. A weekend brings other days with it.',
        'Add a note if you want one, then click **Request call** or **Request no call**.',
        'It shows in red until a scheduler decides. Approved call turns green and approved no call turns purple. A denied request leaves the calendar.',
      ],
      example: 'AA clicks Fri May 14, 2027. **Request call** covers Mon May 10, Fri May 14 – Sun May 16 and Thu May 20. **Request no call** covers just Fri May 14 – Sun May 16. The last day to ask is Thu Apr 15.',
      more: [{ ask: "No Request call button, or can't click it?", text: 'Someone already has a day it would cover, you already have a request there, or requests have closed. The day says which. If someone has the day, swap with them.' }],
      why: ['weekend', 'deadline'] },

    { id: 'vacation', title: 'Ask for vacation',
      steps: [
        'On the Calendar, click the first day you want off, then **Request vacation**. That day is now picked.',
        'Click each other day you want off. Click a day again to take it out.',
        "Check the days on the card. It also says which weekend days you'd be kept off call.",
        'Click **Send{}**. The button says how many days, such as **Send {5 days}**.',
        'The days show in red until a scheduler decides, then blue.',
      ],
      example: 'AA wants Mon Jun 7 – Fri Jun 11, 2027 off. AA clicks Mon Jun 7 and **Request vacation**, then the other four days, then **Send {5 days}**.',
      more: [
        { ask: 'Adding days to a vacation you already asked for?', text: 'Click one of its days. The button says **Add vacation days**.' },
        { ask: 'Already on call one of those days?', text: 'Swap that call, or ask to withdraw it, first.' },
      ],
      why: ['any-time', 'weekends-off', 'call-first'] },

    { id: 'change', title: 'Change your mind',
      steps: [
        'Click the day on the Calendar, or find the request on My requests.',
        'Click the button for where it stands:',
        "If it asks whether you're sure, read which days it covers, then click the red button. **Keep it** changes nothing.",
      ],
      table: { after: 2, head: ['Your request is', 'Click', 'What happens'], rows: [
        ['Still waiting', '**Delete request**', "It's gone right away"],
        ['Approved call or no call', '**Ask to withdraw**', 'A scheduler has to release the days'],
        ['Approved vacation', '**Give back {Fri Jun 11}** for one day, or **Give back all {5} days**', 'You stay off until a scheduler releases them'],
      ] },
      tips: [
        'It asks for any vacation you give back, and for any request that covers more than one day.',
        'To give back just one day of a longer vacation, click that day on the Calendar.',
        "Approved call can be withdrawn until requests close, unless it's already on a finished schedule. After that, swap it.",
      ],
      example: 'AA clicks **Give back all {5} days**, then **Give back {5 days}**.',
      why: ['give-back', 'swap'] },

    { id: 'give', title: 'Give away or trade a day',
      steps: [
        'On the Calendar, click your day. Under **Swap this call**, choose who to swap with.',
        'If you have other days in that package, choose just this day or all of them.',
        "Choose **Give {it} away**, or **Trade for one of {BB}'s days** and tick the days you'd take.",
        'Click **Ask {BB} to take {it}** or **Offer {BB} this trade**.',
        'Nothing changes until BB confirms.',
      ],
      example: 'AA has the weekend of Fri May 14, 2027 and gives BB just Sat May 15. AA keeps the other days.',
      more: [{ ask: 'Made an offer by mistake?', text: 'Click **Cancel** on its line on My requests.' }],
      why: ['swap'] },

    { id: 'get', title: 'Get a day someone else has',
      steps: [
        'On the Calendar, click their day. Look under **Swap with {BB}**.',
        'If BB has other days in that package, choose just this day or all of them.',
        'Choose **Just ask for {it}**, or **Trade: offer one of my days in return** and tick the days BB would take.',
        'Click **Ask {BB} for {it}** or **Offer {BB} this trade**. Nothing changes until BB confirms.',
      ],
      why: ['swap'] },

    { id: 'answer', title: 'Answer a swap offer',
      steps: [
        "Open My requests. The number next to it means there's something to look at.",
        'On the line waiting for you, click **Show on calendar**.',
        'Read who takes what, and any warning.',
        'Click **Confirm swap** (or **Confirm trade**) or **Decline**.',
      ],
      more: [{ ask: 'Off that day?', text: "The button says **Give up {Sat May 15} and confirm** instead. You'd be on call that day, and the rest of your time off stays." }],
      why: ['swap'] },

    { id: 'follow', title: 'See what happened to a request',
      steps: [
        'Open My requests. **Current** lists everything still open, soonest first.',
        "Read the line. It shows every step with its date and time, and who it's waiting for.",
        'If it says "Waiting for you to acknowledge it", click **Acknowledge**.',
        'Settled ones are under **History**, at the bottom. Click it to open it.',
      ],
      more: [{ ask: 'Want to know about a day, not a request?', text: "Click the day on the Calendar, then **History of this day**. For everyone's requests, open the History page from the menu." }] },

    { id: 'phone', title: "Put your days on your phone's calendar",
      steps: [
        'Open Settings and find **Calendar on your phone**.',
        'Click **Make my link**, then **Copy**.',
        'Open **Add it to iPhone**, **Add it to Google Calendar** or **Add it to Outlook**, and follow the steps there.',
      ],
      tips: [
        'Keep the link to yourself. Anyone who has it can see your days.',
        'Changes can take a day or more to show, so for the next two days trust the Call Schedule.',
      ] },

    { id: 'emails', title: 'Choose which emails you get',
      steps: [
        'Open Settings and find **Email notifications**.',
        "Untick any email you don't want. It saves by itself.",
        'Under **Replies**, choose whether people can reply to emails you cause.',
      ] },
  ] },

  { name: 'For schedulers', tasks: [
    { id: 'decide', title: 'Approve or deny a request',
      steps: [
        'Open Approvals and click **Show on calendar** next to a request. Or click its red tag on the Calendar.',
        "Read who asked first, any rule it goes against, and the person's counts before and after.",
        'Add a note if you want one, then click **Approve** or **Deny**.',
        'Click **Next{}** to go on to the next one, or **Done**.',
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
        'On the Calendar, go to the month and click **Build {February}** (the button names the month).',
        "Decide any requests listed at the top. The month can't be saved until you do.",
        'Click a day, then the person to put on it. A weekend fills the whole package unless you choose just that day.',
        'Keep going until every day is filled. The counts change with each pick.',
        'Click **Save {February}**, then **Save and show everyone**.',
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
        'On the Calendar, go to the month and click **Change {February}**.',
        "Click the day. If it's part of a package, choose the whole package or just that day.",
        'Click the person to put on it.',
        'Click **Save {February}**, then **Save and show everyone**. Before you do, it lists who loses which days. Each of them gets an email.',
      ],
      tips: ['On a phone, **Save {February}** is just **Save**.'],
      more: [{ text: "Days that have passed and days from a swap can't be changed." }] },

    { id: 'take-back', title: 'Take back or put back a vacation day',
      steps: [
        "On the Calendar, click a day of the person's vacation.",
        'Click **Take back vacation days** and tick the days.',
        'Read what else opens up, such as the weekend next to it. Add a note if you want one.',
        'Click **Take back{}**. The button names the day, or how many. It happens right away, and the person gets an email.',
      ],
      more: [{ text: 'To undo it, click the same day, then **Put back vacation days**, tick the days, and click **Put back{}**. If the chair took the day back, only the chair can put it back.' }],
      why: ['approved', 'who-decides'] },

    { id: 'account', title: 'Approve a new account',
      steps: [
        'Open Approvals and find **New account{}**.',
        'Check the initials. It says whether they link to someone already on the schedule or add a new call taker.',
        'Click **Approve** or **Deny**.',
      ] },
  ] },
]

// Every task with its number, 1 to 15, in the order of the page.
export const TASKS = SECTIONS.flatMap((s) => s.tasks).map((t, i) => ({ ...t, n: i + 1 }))
export const FIRST_TIME = TASKS[0] // the one people can read before they sign in

// A sentence in pieces, for the page: [{ text, bold }].
export const pieces = (text) => text.split('**').map((t, i) => ({ text: i % 2 ? t.replace(/[{}]/g, '') : t, bold: i % 2 === 1 })).filter((p) => p.text)

// For the checks: the words from the screen in a sentence, with their brackets.
export const namesIn = (text) => text.split('**').filter((_, i) => i % 2)
