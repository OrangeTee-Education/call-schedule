# Call Schedule

A small web app for the department's informal call schedule. Call takers request call days, no-call days and vacation on a shared calendar; the schedulers approve them; approved days become commitments, and everyone sees the same live counts. One of the schedulers is the chair, whose decision is final.

- **Front end:** Vite + React, hosted on Netlify.
- **Back end:** one Supabase project (`Call Schedule`, ref `lfobqwivmhoqedqspiie`). There is no server of our own: every rule and permission is enforced in Postgres, so the website can't bypass approval.
- **Spec:** the "Call & Leave Request App — Spec" doc.

## How it works

| Piece | Where |
| --- | --- |
| Tables, access rules, workflow functions, counts views | `supabase/migrations/` |
| Calendar | `src/components/CalendarPage.jsx` |
| The phone layout (#11): how wide a phone is, its menu, and its styles | `src/phone.js`, `PhoneMenu.jsx`, and the last block of `src/styles.css`; which weeks a phone shows is `phoneGrid` in `src/dates.js` |
| The month on paper (#12): what the Print button and Ctrl+P print | `PrintMonth.jsx`, and its styles in `src/styles.css` (search for `.paper`); which weeks it shows is `printGrid` in `src/dates.js` |
| Day pop-up: placing, dragging and closing it, and what's inside (request buttons, your requests) | `DayPopup.jsx`, `DayPanel.jsx` |
| Swapping, in that pop-up: give away, ask for, trade (#36) | `SwapBox.jsx`; the names and "who takes what" wording are in `src/swaps.js` |
| One of your requests, with its delete / ask-to-withdraw button (pop-up and My requests) | `OwnRequest.jsx` |
| Someone else's decided request, with the button to overrule it (pop-up, for PD and MW) | `DecidedRequest.jsx` |
| Counts panel, the short counts in a phone's build bar, and full breakdown | `CountsTable.jsx`, `CountsPage.jsx` |
| Deciding a request: click its red tag on the calendar, and it opens in the day pop-up | `DecideRequest.jsx`, opened by `CalendarPage.jsx` and `DayPanel.jsx` |
| Approvals page: new accounts, and a list of waiting requests that each open on the calendar | `Approvals.jsx` |
| Notes for the scheduler: which rule approving would break | `notes_for` in the database, shown by `DecideRequest.jsx` and `DecidedRequest.jsx` |
| The Rules page (#9): 13 rules in three areas, then an example of each | `RulesPage.jsx`; what it says, and how each example's days are worked out, is in `src/rules.js` |
| The How to page (#88): 15 tasks, each with its steps, and "First time here?" on the sign-in page | `HowToPage.jsx`, `Login.jsx`, and `HowToSteps.jsx`, which both use; every word is in `src/howTo.js`, and the pictures are in `public/how-to`, taken by `scripts/how-to-pictures.js` |
| Asking for vacation (#40): the days are clicked on the calendar, and a card beside it sends them | `CalendarPage.jsx` and `VacationCard.jsx`; what it says is worked out in `src/vacation.js` |
| Giving back vacation days, one or all (pop-up and My requests) | `OwnRequest.jsx`; `give_back_day` and `withdraw_request` in the database |
| A scheduler taking back days of someone's approved vacation, or putting them back (#54) | `VacationDays.jsx` (the day pop-up, and the tick list), also opened by `BuildPanel.jsx`; which days, and why not, is in `src/takeBack.js`; `take_back_vacation` and `put_back_vacation` in the database |
| A swap offer on the calendar: its days, warnings, Confirm and Decline (#75) | `SwapOffer.jsx`; which day it opens at is `swapDays` in `src/swaps.js` |
| My requests (#84): Current, History, and the number in the menu | `MyRequests.jsx`; which list a line is in, and what it's waiting for, is `src/myRequests.js`; what happened, step by step, is `my_page` and `my_entries` in the database, in the words of `src/history.js`; the number is in `App.jsx` |
| Building a month on the calendar (#32): the bar with progress, Undo, Start over and Save, and the pop-up that puts someone on a day | `BuildBar.jsx`, `BuildPanel.jsx`, opened by `CalendarPage.jsx` |
| Which days a click fills, who's greyed out, what the draft does to the counts, each person's days that month | `src/build.js` |
| A month being built (only its owner sees it), and saving it | `month_drafts`, `save_draft` and `save_month` in the database |
| Requests to decide before a month can be saved, each with a button to show it on the calendar | `WaitingList.jsx` |
| Who's off, which requests are waiting, and who asked first (#72): the app's copy of the database checks | `src/timeOff.js` |
| Post-call (#60, #62): who can't be on call because of a call the day before | `post_call_days` and `post_call` in the database, mirrored by `src/postCall.js` |
| The History page (#8): a card for each request, its steps, and who else asked for the same days | `HistoryPage.jsx`; the words, and which step goes on which card, are in `src/history.js`; who may see what is `history` in the database |
| One day's history, in its pop-up (#8) | `DayHistory.jsx` |
| Notes on requests and swaps, only the ones you may read (#8) | `visible_notes` in the database, added to the requests and swaps in `App.jsx` |
| Email preferences, and whether people can reply to your emails | `Settings.jsx` |
| Your calendar link (#10): making, copying and resetting it, and how to add it to a phone | `CalendarLink.jsx`, on the Settings page; `my_calendar_link` and `reset_calendar_link` in the database |
| What a phone gets from that link (#10) | `supabase/functions/calendar/`; which days is `calendar_days` in the database |
| Who gets which email, and what it says | `email_person` and the actions that call it, in `supabase/migrations/20261221000001_emails.sql` |
| How an email looks: its link and footer | `supabase/functions/send-email/`, mirrored by `src/emailLook.js` for the practice outbox |
| What a request opened from an email's link says when it's already decided or withdrawn | `linkedStatus` in `DayPanel.jsx`; for a swap offer, `SwapOffer.jsx` |
| The page that confirm and reset links open | `EmailLink.jsx` |
| Wording of the confirm and reset emails | `supabase/templates/` |
| Sending email | `supabase/functions/send-email/`, called by `public.send_email` in the database |
| Automatic checks that the rules still hold | `tests/`, run by `.github/workflows/checks.yml` |
| The practice copy (`npm run practice`), its Emails outbox and its Phone calendar | `scripts/practice.js`, `PracticeBar.jsx`; its January is in `scripts/practice-january.js` |
| The demo page (#96), call.orangeteelabs.com/demo | `demo/`, built by `vite.demo.config.js`; what it starts with is in `scripts/practice-demo.js`; the link to it is in `Login.jsx` |
| How Claude works on this repo, and what a code review looks for (#70) | `CLAUDE.md`, `REVIEW.md` |
| Keep the free Supabase project awake | `.github/workflows/keep-alive.yml` |

**Building the month (#32).** Whoever makes the schedule (PC, PD or MW) builds it on the calendar. **Build February** turns the calendar into a draft of that month, with approved call and holiday sign-ups already on it:

- **Click any day, in any order,** and pick someone. A Fri, Sat or Sun, or the Monday before or Thursday after, fills the whole package, holiday weekends included (the same rule as a call request). A Tuesday or Wednesday fills just that day. The pop-up also offers **Just this day**, to split a weekend. The days a pick would fill are outlined while the pop-up is open.
- **The list of people shows who can't be picked, greyed out, and why:** on vacation, approved for no call, a weekend blocked by vacation, or post-call (#62, see the rules below). For a package, one day off rules the person out; **Just this day** still works on a day they're free. Each name shows their total for the year and how many of those days are in that month (#74), like "13 total (6 in Jan)", their weekdays and weekends, and who asked for call that day.
- **Someone greyed out because of vacation has a link: Take back Wed Feb 24… (#54).** It opens a tick list with the days in the way already ticked; for a weekend blocked by vacation, that's the Monday or Friday next to it. It happens at once, not when the month is saved, so the two of you can talk before the month is final. The draft is kept.
- **The counts at the side (on a phone, in the bar at the bottom) change with every click.** *Anticipated* includes the draft. *Actual* doesn't change until the month is saved.
- **The counts are written as additions (#74),** so there's no math to do: the person's days in the rest of the year, their days in the month being built in blue, a line, and the year's number in bold. Building January 2027, SC starts at 7, **+6**, line, **13**. The blue number is days already assigned and the draft together, so nobody gets overloaded in one month just to even out the year. No days that month, just the one number. "January" means the days built with it, the same ones as "10 of 32 days filled" (see "Which days belong to a month" below). December 2027 is built with three days that count in 2028. They're left out of the blue number, as they are from the 2027 counts, and the line under the counts says so.
- **The pop-up opens beside the day, off the counts (#74).** While building, it's on the right of the day, or on the left when the right would cover the counts: Mon Jan 4 opens on the right, Fri Jan 8 on the left.
- **A package click fills only open days, and days that were with whoever had the clicked day,** so clicking a weekend again moves it all. Anyone else's days stay: approved call, a holiday sign-up, a day filled in the draft for someone else, a day from a swap. The pop-up says who keeps what.
- **An approved call or holiday sign-up can still be given to someone else on purpose:** click that day and pick someone. When the month is saved, the person who loses it gets an email saying so, and so does whoever approved the request (Matt, Dec 20, 2026). Each email follows their "approved or denied" email setting.
- **Never changed:** a day that has passed with someone on it (#41), and a day someone took in a swap.
- **The draft is private and kept in the database** after every click, so it's there after a closed browser, a computer that wipes it, or on another computer. Nobody else sees it, other schedulers included. **Undo** takes back the last click; **Start over** clears the draft, leaving approved call and holiday sign-ups. **Stop building** keeps the draft for later.
- **Which days belong to a month:** a weekend package belongs to its Friday's month (#24). February 2027 is Feb 1–28 plus Thu Mar 4, the Thursday after the Feb 26 weekend; Thu Feb 4 went with January's Jan 29 weekend. Days that go with another month show "with January" and are built there.
- **Save February** works once every day is filled and nothing touching the month is waiting. It asks first, listing any days that go from one person to another. Every day becomes confirmed, and everyone sees it. It can be saved on the deadline day: a request that comes in later for a day someone has can't be approved.
- **A saved month can be built again** (**Change February**): days still to come can change, and Save runs the same checks. If another scheduler saved the month after you started a draft, the bar says so; your changes are still there.

**Every pop-up can be moved (Matt, Dec 24, 2026: #74, #75).** On a computer, drag it by its heading to see what's behind it: SC's Wed Dec 30, when a trade opens on Mon Dec 28. It stays there until it closes or you click another day, which opens beside itself. It can't leave the window, and dragging never decides or changes anything. On a phone it stays the sheet at the bottom. A new kind of pop-up goes in `DayPopup.jsx`, so it can be moved too.

**Deciding requests (#44).** Every decision happens with the calendar in view. A scheduler clicks a red tag, and that request opens in the day's pop-up: its days outlined, when it was sent (and which came first, if others asked for the same days), the rule notes, the person's counts before and after with their row highlighted in the counts panel, an optional note, then **Approve** or **Deny** (for a request to withdraw: **Release days** or **Keep as is**). The calendar changes at once: green for call, purple for no call, an approved vacation turns blue and moves to the bottom of the box, a denied request disappears. **Next** opens the next request waiting for you. PD and MW can click a green or purple tag to overrule it. Without a mouse: open the day, and its requests are buttons in the pop-up. A link ending in `#request=<id>` opens a request on the calendar too, after signing in if need be; the Approvals page and the emails (#6) use it. If someone else already decided it, or it was withdrawn, the pop-up says so.

**Two requests for the same day (#72).** Whoever asked first is on top: in the day's box on the calendar, in its pop-up, and in the lists of requests to decide. The kind doesn't matter: call, no call and vacation all go by when they were sent. The card names both people, whichever request is open: "SC also asked for vacation Wed Jan 6, sent Wed Dec 23 at 5:44 PM. **JG's request came before SC's.**" The lists go by each request's first day, then by who asked first. This only shows who asked first; the scheduler still decides. My requests goes by date too (#84).

**Answering a swap offer (#75).** This happens with the calendar in view too. **Show on calendar** on My requests, or the link in the email (`#swap=<id>`, after signing in if need be), opens the offer at its first day: its days outlined, who takes what, when it was sent, the note, and every warning. The person it was sent to has **Confirm** and **Decline** there, and nowhere else. The person who made it sees who it's waiting for, and cancels it on My requests. Once it's answered, the answer is news on My requests for whoever made the offer, like any other (#84, below). `acknowledge_swap` and `swaps.acknowledged_at` were for the first version of that, and aren't used any more, except that the time still shows as a step on the swap.

- **Days in two months:** the offer names the days that aren't on the page, and **Show May** goes there with the offer still open.
- **Days that have passed:** it still opens from the link, so it can be declined. On both people's My requests it's in History, "Never answered" (#84).
- **Already confirmed, declined or cancelled:** the pop-up says so, with no buttons.
- **In the middle of building a month:** opening an offer stops building. The draft is kept.
- **Already had the app open:** following a link loads the latest first, so an offer that just came in is found.

**Vacation on the calendar (#40).** Click a day, choose **Request vacation**, then click each other day you want off, once. Click a day again to take it out. Each day picked shows the red pill it will have, "JG vacation", with **not sent** under it until **Send** (#73). Days can have gaps, and you can change months on the way. A card beside the calendar (at the bottom of the screen on a phone) lists the days, the weekends they'd block and call you'd keep next to them, and **Send** sends them all as one request. A day that can't be picked says why. **Cancel** or Esc backs out, and the pills go too. On a day of a vacation you already have, the button says **Add vacation days**, and only the new days are sent. To give days back, click one: **Give back Mon Apr 12** or **Give back all 5 days**. Vacation has no deadline, so all of this works after the 15th too.

**Who's on vacation (#73).** Approved vacation is a blue pill at the bottom of the day's box, one for each person: "TC vacation". So red is waiting, green is approved call, purple is approved no call and blue is on vacation. None of it depends on color: a waiting pill has a dashed edge and a clock, an approved one a solid edge and a check, and each has its words, plus hidden text for screen readers. Clicking a blue pill opens the day, where a scheduler can take days back (below).

**Taking back someone's vacation (#54).** A scheduler clicks a day someone has off, then **Take back vacation days**, and ticks the days. They're outlined on the calendar, and the pop-up says which weekends would open. **Take back 2 days** does it, and the person is emailed. A day taken back says so in the pop-up, with **Put back vacation days**.

**On a phone (#11).** Below 841 px wide, the same calendar gets smaller boxes, so all seven days fit and nothing scrolls sideways:

- **The boxes use short words.** Tags keep their initials and words ("JG call", "PD no call"), on two lines if needed. A holiday says "Holiday". Vacation is a pill for each person, "TC vac", with "not sent" under it while you're still picking days (#73). Tap the day for the holiday's name.
- **A last week that has nothing to do with the month is left out.** December 2026 drops Jan 3–9. April 2027 keeps May 2–8, because the Apr 30 weekend runs to Sun May 2 and Thu May 6.
- **The month comes first.** Requests to decide are one line above it that opens with a tap. The help text, the color key and the counts are below it.
- **One Menu button** at the top holds every page, who's signed in, and Sign out. Its number adds up what waits for you: requests and accounts to approve, and swaps to answer.
- **Building a month:** a bar stays at the bottom with everyone's total and weekends, the draft included, the total written as the same addition (#74: Other, + Jan, Total), then how many days are filled, **More** (Start over, Stop building), **Undo** and **Save**. Tap the counts for the full table, or "20 of 28 filled" for the days still open. What stops the month being saved stays above the calendar. A draft that couldn't be kept says so in the bar.
- **The Counts page** splits each table in two: the days of the week, then weekends and holidays.

There is only one calendar in the code. The phone styles say `@media screen and (max-width: 840px)`: "screen" keeps them off paper, since a portrait letter page is only about 816 px wide (#12).

**The month on paper (#12, Matt, Dec 24, 2026).** **Print** is next to the month's name, or under the calendar on a phone. Everyone has it. It prints the month on one landscape letter page, for a wall: who's on call in big letters, "Open" where nobody is, holiday names, and a pill for each person who's on vacation or approved for no call. No-call days are there so someone looking for a trade can see who not to ask.

- **What stays off:** pending requests, weekends blocked by vacation, post-call and the counts, which one swap would make wrong. Time off someone asked to give back stays on until it's released.
- **Which weeks:** only those with a day in the month. April 2027 stops at Sat May 1, so the rest of the Apr 30 weekend is on May's page. January, May and October 2027 have six weeks and smaller boxes. Days of the months on either side are gray, with only who's on call.
- **Crowded days get smaller initials.** Four or five pills go two across, and say "vac".
- **While you're building a month, your draft prints,** marked **DRAFT**, with how many days are filled. You can print only your own draft, but once it's on paper anyone can read it. A month that isn't finished, printed when you're not building it, says **Not final**.
- **At the bottom is when it was printed.** A swap after that isn't on it.
- **Ctrl+P on the calendar prints the same page.** The other pages print as they look.
- **It works in black and white:** vacation pills are shaded, no-call pills are white, and both have their words.
- **A phone that won't print sideways** gets the same page on an upright sheet, with smaller letters.

**The Rules page (#9).** **Rules** in the menu, for everyone who's signed in: 13 short rules (call and no call, vacation, everything), then one example calendar for each.

- **What belongs on it:** a rule someone needs to know *before* they click. What the app explains when it comes up stays off, and so does every edge case. The full list is below, for whoever works on the app.
- **It can't drift from the app.** The example days come from the same functions the calendar uses (`src/dates.js`, `src/postCall.js`), and `tests/rules.test.js` acts each example out in the database. The wording is written by hand, so read it again when a rule changes.
- **It names positions, not people** (#88). The people in the examples, AA, BB and CC, are made up.
- **Two things it leaves off on purpose** (Matt, Dec 22, 2026): that a scheduler can take back a vacation day (#54), and any promise about keeping counts even.

**The How to page (#88, Matt, Dec 26, 2026).** **How to** in the menu, just before Rules, for everyone who's signed in: 10 tasks for everyone and 5 for schedulers. Everyone sees all 15. Each is one line that opens to its steps, and any number can be open at once.

- **One step at a time, with a picture** (Matt, Dec 26, 2026, instead of a page of text): one short line, the screen with an orange ring around what to click, and **Back** and **Next**. A phone shows a phone's screens. The tips, the example, the "can't click it?" answers and the "why" links are folded under **Good to know**.

- **The steps are written once, in `src/howTo.js`.** The page, the sign-in page, the pictures and the checks all read them there. The top of that file explains how to write one: words with two stars around them are names on the screen, and a part in curly brackets changes with the day, the person or the count.
- **The checks follow every task, on a computer and on a phone.** They click the names in the steps, so a button that's renamed makes a check fail until its steps say the same.
- **`npm run pictures` retakes the pictures,** all 122 in about five minutes, or only some tasks: `npm run pictures -- call vacation`. It needs Chrome or Edge. It clicks through a throwaway copy of the schedule where everyone has made-up initials and email addresses, because the sign-in page is public. Look at each picture that changed before committing it. A check fails if the names in a step aren't the ones it had when its picture was taken, or if a picture is missing or left over. It can't see a new color or layout, so run the command after any change to a screen.
- **Why** links go from a task to the rules behind it. That rule then has **Back to How to** next to it, and the task is still open at the same step, by that link or by the menu. Someone who opens Rules from the menu doesn't see that link.
- **"First time here?"** on the sign-in page is the first task, for someone who can't sign in yet. It shows nothing else from the app.
- **What stays off:** the screens of other calendar apps, which change without us knowing. The steps for each are on the Settings page (#10).
- **On a phone** two things look different: the pages are under **Menu**, which the top of the page says, and **Save February** is just **Save**, which both tasks that use it say.

**My requests (#84, Matt, Dec 25, 2026).** Each request, swap or other change is one line, with its days first, because people look for a day and not for a kind of thing.

- **Current is everything still open,** soonest first. Every line says who it's waiting for and what they need to do, yellow when that's you and red when it's someone else. **History is everything settled,** latest first: one closed line under Current that a click opens. Every line is in one of the two, never both and never neither.
- **What it's waiting for,** and when it moves:

  | Line | In Current it says | Moves to History |
  | --- | --- | --- |
  | A swap offered to you | Waiting for you to answer | When you answer |
  | A swap you offered | Waiting for PD to answer | When you cancel it. Once it's answered, that's news |
  | A request, or one you asked to withdraw or give back | Waiting for a scheduler to decide | When you delete it. Once it's decided, that's news |
  | News: something someone else did | Waiting for you to acknowledge it | When you click **Acknowledge** |

- **Every line has its whole trail (Matt, Dec 26, 2026):** each step with its date and time, oldest first, the same in Current and in History. JG asks SC for Fri Apr 23. JG's line says "You asked", "SC confirmed it", "You acknowledged it". SC's says "JG asked", "You confirmed it", "JG acknowledged it".
  - *In a swap, both people see who acknowledged it and when.* It isn't news to the other one: it adds nothing to their number, and their line stays where it is. On a request, only the person who asked sees that they acknowledged it.
  - *Days given back or taken back* become a line of their own, which starts from when the vacation was asked for. What happens to the other days after that isn't on it.
- **The day after its last day, everything is settled.** JG offers SC a trade of Mon Dec 28 for Wed Dec 30, and SC never answers: on Dec 31 it's in both people's History, "Never answered". A request nobody decided says "Never decided". The History page in the menu says the same.
- **Seeing it isn't enough.** Only **Acknowledge** or the date settles news. One click covers all the news on that line, and nothing that came after the page loaded.
- **A line can come back:** PD overrules a denial JG had acknowledged, or JG asks to withdraw an approved call.
- **A line goes by its first day.** Mon Apr 19, Fri Apr 23 – Sun Apr 25, Thu Apr 29 is under Apr 19. With the same first day, whoever asked first comes first (#72).
- **Ask to withdraw** and **Give back** stay on an approved request until its days pass, in Current and in History.

**The number on My requests (#84).** It's how many swaps are waiting for your answer plus how many changes you haven't seen. On a phone it's in the Menu button's number too.

- **What counts as a change:** something someone else did to your request, your swap or your days. A decision, one that was overruled, vacation taken back or put back, an answer or a cancelled offer, a day a saved month moved from one person to another (both hear), and a fix in the SQL editor. A scheduler also hears when their own decision is changed, in the same cases as the emails.
- **What doesn't:** anything you did yourself, open days a saved month fills in, a schedule loaded all at once, weekends blocked by vacation being worked out again, reminders, and changes to settings, holidays, accounts or roles.
- **One click by someone is one change,** however many days it covered.
- **Opening the page takes the changes off the number,** on every device, and they say **New** until you leave the page. A swap counts until you answer it. A change that comes in while the page is open counts until you click My requests again or leave, so a computer left open at work hides nothing from your phone.
- **Where it comes from:** `my_entries` works it out from `audit_log`, as the History page does, so approving, swapping and saving didn't change. `my_page` is what the page asks for: those, every step on your own requests and swaps, and who acknowledged them. `entries_seen` keeps what each person was shown and has acknowledged. Both it and `entries_start` are closed to the website, and never get the log trigger, or every visit would add a line to the log.
- **Everyone starts at zero.** `entries_start` holds the last line of the log from when the file was applied; nothing before it counts.
- **At launch,** once ZZ, the test requests and their rows in `audit_log` are gone (roadmap #1), start it again in the SQL editor, so nobody hears about the cleanup: `update public.entries_start set after_id = (select coalesce(max(id), 0) from public.audit_log);`

**The History page (#8, Matt, Dec 24, 2026).** **History** in the menu, for everyone on the schedule. It answers "what happened to my request, and what got in the way?"

- **One card per request, with its steps oldest first:** JG asked, PC approved it, JG asked TC to take Sat Apr 24, TC confirmed. Giving back or taking back a vacation day is a step on that vacation's card.
- **The cards are in the order people asked,** so JG (Mon Jan 11) comes before SC (Tue Jan 12) for the same weekend.
- **It names who else asked for the same days,** with a button to their card: "JG asked for the same days on Mon Jan 11, before SC. PC approved it." Call competes with call, and time off with time off, if both were in play at the same time. It says only what happened, never "denied because of JG": the app doesn't know why.
- **One month at a time, by the days asked for.** JG's Sat Apr 24, approved in January, is under April. It opens on the calendar's month. A weekend that runs into May is in both. Settings and accounts have no days, so they go by when they happened.
- **Everyone, Mine or one person,** and one kind (a request with a swap in it is under Swaps too).
- **Not requests, so cards of their own:** a saved month (**Show the days** says who got which), a swap of days that didn't come from a request, 2026 and the 2027 holiday sign-up (loaded all at once), a change to settings or a holiday, and a fix made in the SQL editor ("A fix in the database put JG on Mon Apr 19").
- **Everyone sees denied requests and declined swaps.** Notes don't show to everyone (see "Notes are private" below), and accounts and roles are only for the schedulers.
- **Left out on purpose:** weekends blocked by vacation being worked out again, what each person has seen or acknowledged, someone's email checkboxes, and days a saved month only confirmed. Drafts aren't logged at all.
- **A day's own history** is one closed line at the bottom of its pop-up. It opens to every step for that day, oldest first, whosever request it was.
- **Where it comes from:** `audit_log`, which every change is written to by the database itself. Everything done in one click has the same time and the same person in it, which is how the page knows six rows were one approval. The log itself can be read only by the schedulers. Nobody using the website can change it.
- **To add a line by hand,** for something the app didn't do itself: `insert into public.audit_log (table_name, action, new_row) values ('history', 'NOTE', '{"text": "Test entries from before launch were removed."}');`
- **At launch,** when ZZ and the test requests are removed (roadmap #1), their rows in `audit_log` go too, after saving a copy. Then add the line above, and start the number on My requests again (above).

The calendar opens on the current month. If you move to another month, it stays there while you look at other pages; a refresh or a new sign-in goes back to the current one.

**2026 is there to look back at (#66, Matt, Dec 23, 2026).** Every day of 2026 is loaded as a confirmed day, next to 2027's (`supabase/migrations/20261223000001_load_2026.sql`), with that year's holidays and its own counts. The 2027 tally still starts at zero. Its months have no Build button, because 2027, the first year in `settings`, is the first one that can be built. Vacations weren't loaded, because only who was on call was recorded. A day that was read wrong off the wall calendar is fixed like any other past day (see "What's past is past").

**The words for people (#88, Matt, Dec 26, 2026).** The app talks about **call takers, schedulers and the chair**, everywhere: on screen, in emails and in messages from the database.

- **A scheduler** is anyone who can decide requests and build a month. **The chair** is one of the schedulers. There's only one, and the chair's decision is final.
- **No message names someone's job by their initials,** because the people and the roles may change. Initials stay where they record who did something: "Approved by PD", "JG asked SC".
- **In the code,** the chair is whoever has the role `vacation_scheduler`. `call_scheduler` and `admin` are schedulers, and `admin` can also overrule (see "Overruling a decision"). A role of the chair's own is #43.
- **Who they are now:** PC, PD and MW are the schedulers, and PD is the chair. This README uses their initials below, for whoever works on the code.
- **A check looks for the old words** in every function in the database, every file in `src` and the sign-up emails. `test_reminder` isn't included: it's only for the SQL editor, and nobody sees it in the app.

Rules the database applies:

- **Weekend package.** A call request on any Fri/Sat/Sun covers Fri–Sun plus the Monday before and the Thursday after. Holiday variations: a Monday holiday adds the holiday itself, for six days in all (Independence Day 2027: Mon Jun 28, Fri Jul 2 – Mon Jul 5, Thu Jul 8), and the weekend after it has no Monday before, because the holiday belongs to the earlier weekend; Thanksgiving covers the Monday before, Thursday, Fri–Sun and the next Thursday; a Thursday-only holiday (Veterans Day) isn't added to the weekend before it. A no-call request on a weekend covers just the block. A request never covers part of a weekend. If someone else already has the Monday before, or the Thursday after (#35), they keep it and the rest of the package can still be requested and approved. A call request on the Monday before or the Thursday after asks for the whole package too; if someone else already has its Fri–Sun, it's for that day alone. A no-call request on a Monday or Thursday is just that day.
- **Deadline.** Call and no-call requests for a month close on the 15th of the month before (`settings.request_deadline_day`). After that, changes are swaps. A weekend package follows its **Friday's** deadline as a whole, even when it crosses into another month: Sat May 1 goes with Fri Apr 30, so it closes Mar 15, and Mon Mar 29 stays open until Mar 15 as part of the Apr 2 weekend. Every day of a weekend package follows its Friday's deadline, the Monday before and the Thursday after included, so a day never has two deadlines.
- **Call requests are for open days (#35).** A day someone already holds is theirs, whether it came from an approved request or the finished schedule. A call request that would include someone else's day is refused, and the pop-up says who has it (a Monday before or Thursday after that someone keeps doesn't count, see above). Getting that day is a swap with them: the pop-up's **Swap with SC** asks for just that day or all their days in the package, or offers a trade (#36), up to the day itself, after the request deadline too. No call can still be requested on a day someone else has.
- **One request per day.** For each day on the schedule a person can have one request: call, no call or vacation, whichever came first. Only days that are still theirs count, so after swapping a call away they can ask for that time off. To change what you asked for, take the first request back, then ask again. An exact repeat of your own vacation request is refused too, but a vacation can be extended with overlapping dates: only the new days are saved, so each vacation day belongs to one request (#40). The one exception is a day whose call you've asked to withdraw: you can ask for vacation on it too.
- **Taking a request back.** Deleting a pending request works any time. Approved days need the scheduler to release them. Approved *call* can't be withdrawn once its deadline has passed; offer a swap instead. Days already confirmed on a finished schedule aren't released either: the person keeps them, or swaps them. Days they already had before the request stay theirs too. Nothing is erased: the request stays on record as Withdrawn.
- **Giving back vacation (#40).** One day, or everything left. Each day given back becomes a request of its own, so the schedulers decide each one separately, and the rest of the vacation isn't touched. You stay off until it's released. Days that have passed can't be given back.
- **Who decides.** Any scheduler (PC, PD or MW) can decide any request, call, no call or vacation, except their own (Matt, Dec 17, 2026, #44). **Nobody decides their own request**, MW included. PD can still overrule anyone (below). `requests.approver_role` is still filled in, but no longer decides who can approve.
- **Overruling a decision.** Done on the calendar: click a day, and PD and MW see its decided requests, denied ones too.
  - *Who:* PD can overrule any decision on someone else's request, and PD's decisions are final. MW can overrule PC's decisions and change MW's own. PC and call takers can't overrule, and nobody overrules a decision on their own request.
  - *Not an approved vacation:* its days are taken back instead (below).
  - *Taking back an approval* opens only the days that came from that request and are still to come. These stay put: days on a finished schedule, days swapped to someone else, and days the person already had. Example: JG takes Mon Apr 19 in a swap, then has the weekend of Apr 23 approved. If PD takes that approval back, JG still has the Monday.
  - *Approving a denied request* runs the same checks as any approval, and works after the deadline. It's refused if one of the days has passed, or if the person has another request on those days.
  - *Any time, until a day has passed.* What's past doesn't change.
  - *It's logged:* the request keeps only the last decision, and History (#8) shows every one.
- **Taking back a vacation (#54, Matt, Dec 22, 2026).** This replaces "only the person who has an approved vacation can give it up".
  - *Who:* any scheduler (PC, PD or MW), from anyone's approved vacation, PD's included, but never their own.
  - *PD's decisions are final.* PC and MW can take back a day PD approved, and PD is emailed. If PD puts it back, only PD can take it again. If PD takes a day back, only PD can put it back.
  - *Which days:* any of them from today on. The rest stays. A weekend opens only when the Monday or Friday next to it is taken back. Example: JG has Mon Apr 12 – Fri Apr 16 off. Taking back Wed Apr 14 opens nothing more; taking back Fri Apr 16 also opens Sat Apr 17 – Sun Apr 18.
  - *Nobody is put on call by it.* The person is only free again, and can ask for the day again.
  - *Putting a day back:* any scheduler who could take it back. It's refused if the day has passed, or if the person is on call or has another request then.
  - *A day they already asked to give back* is released like any other request.
  - *On record:* the days become a request of their own with the status Taken back, which keeps who approved it. The person sees "Taken back by PD" on My requests, with the note, and it's a change on the number there (#84).
- **No call on a day off.** "Off" means vacation, approved no call, or a weekend blocked by vacation. Building a month greys them out and saving refuses it, for every scheduler. Approving a call request for someone who's off is a note, not a block: the scheduler decides, and only those days come off their time off. (One request per day means that mostly happens on a weekend blocked by vacation.)
- **Post-call (#60, #62).** The day after any call you're off, and can't be put on call again. One of the most rigid rules in the app. It works both ways, so someone on call Wednesday can't be put on Tuesday either, and it crosses months: whoever has Jan 29–31 can't have Mon Feb 1. It's worked out from the schedule and not stored: when the call moves to someone else, so does the day off.

  | On call | Post-call |
  | --- | --- |
  | Tue Apr 13 | Wed Apr 14 |
  | Fri Apr 16 – Sun Apr 18 | Mon Apr 19 |
  | Holiday weekend, Fri Jul 2 – Mon Jul 5 | Tue Jul 6 |
  | Thu Apr 15 | Fri Apr 16, and so the whole Fri–Sun |
  | Thu Jul 1, the day before a holiday weekend | The whole block, Fri Jul 2 – Mon Jul 5 |
  | Wed Nov 24, the day before Thanksgiving | The whole block, Thu Nov 25 – Sun Nov 28 |

  *Inside a block there's no post-call:* Fri–Sun, a holiday weekend's Fri–Mon and Thanksgiving's Thu–Sun are each worked by one person. *Veterans Day* counts like any other Thursday. How strict it is (Matt, Dec 21 and 22, 2026):
  - *Building a month:* strict. The person is greyed out, **Just this day** included, counting the draft and the months on either side, and saving refuses it. Only days the draft changes are checked, so call that was asked for and approved doesn't hold up the month.
  - *Asking for call:* always allowed, next to any call of your own. The pop-up says you'd be post-call, and the scheduler gets a note. Asking for two weekends in a row includes the Monday between them.
  - *Approving, and approving a denied request after all:* a note. The scheduler decides.
  - *Swaps:* a warning, judged on who has what after the swap. The two people decide.
  - *Two weekends in a row with no Thursday call between them,* because of a holiday (in 2027, Nov 5 and Nov 12, and Nov 19 and Thanksgiving): when building, the second one's Monday is the day after the first one's Sunday. Put someone else on that Monday first (Nov 8, Nov 22), and the same person can have the rest in one click.
- **Housekeeping before a month is saved.** Saving a month is refused while a request that touches its days is waiting for a decision (including a withdrawal nobody has answered, and a vacation that would block one of its weekends). The refusal lists every request. A weekend belongs to its Friday's month, so a waiting request for the Apr 2 weekend holds up April, which includes Mon Mar 29.
- **Notes are private (#8, Matt, Dec 24, 2026).** A note can say why someone needs time off. A note on a request, or on its decision, can be read by that person and the schedulers. A note on a swap can be read by its two people and the schedulers. The database keeps to it, not just the screen: the note columns can't be read from `requests` and `swaps`, and `visible_notes()` gives each person only theirs. A new column on either table has to be granted to `authenticated`, or the app can't read it.
- **Swap first, then ask for time off.** You can't request vacation or no call while you're on call during it. Finding someone to take the call is up to you. Approval checks again, in case you took a call while the request was waiting.
  - *For vacation, withdrawing works too (#40).* If the call came from your own approved request and its deadline hasn't passed, ask to withdraw it, then ask for the vacation. The schedulers get two requests, and the vacation can't be approved until the call is released. Withdrawing a weekend call gives up the whole package.
  - *Call in a weekend next to a vacation doesn't stop it (#40).* You keep that call, and the scheduler gets a note. If you swap it away, that day is blocked.
  - *The day after a call, you're already off,* so asking for only that day is refused: there's nothing to ask for. It can be part of a longer vacation.
- **Vacation blackout (#40).** A vacation **Monday** blocks the Fri–Sun before it, and a vacation **Friday** blocks the Sat–Sun after it, for any vacation, one day included. Holidays don't extend this: Tue–Fri off after a Monday holiday leaves the holiday weekend open, and the Wednesday before Thanksgiving blocks nothing. It's worked out again whenever someone's vacation or call days change. A weekend opens only when the Monday or Friday next to it comes off, however that happens. A day they're on call is never blocked; if they swap it away again, it's blocked again. Blocked days that have passed stay as they were.
- **What's past is past.** Once a day has passed, nobody on it changes. Requests, approvals and swaps refuse days that have passed (a request still waiting when its days pass can only be denied), and so does the schedule itself, whoever writes to it. Building a month can fill an empty past day, or confirm the person already on it, but not switch it to someone else. Today can still change. To fix a real mistake, run the fix in the Supabase SQL editor like this: `begin; set local call_schedule.change_past = 'on'; <the fix>; commit;`
- **Notes for the scheduler.** Each request opened from its tag on the calendar, and each denied one PD or MW might approve after all, lists the rules approving would touch, with the rule's name. One list in the database (`notes_for`) drives both the card and the approval, so they never disagree. A request that breaks nothing says "Fits the rules."

  | Rule | What it means for approving |
  | --- | --- |
  | Days that have passed | Refused |
  | One person per day | Refused: the day belongs to someone else (it can't be requested either, #35; this catches a day taken while the request waited) |
  | One request per day | Refused: the person has another request on that day |
  | Release the call first | Refused for now: they asked to withdraw a call on one of these days, and that hasn't been released yet (#40) |
  | Swap first, then ask | Refused: time off while they're on call in it |
  | Weekend package | A note: someone else keeps the Monday before, or a Monday or Thursday goes with a weekend that isn't theirs |
  | Day off | A note: they're off then; approving takes only those days off, and says which weekends open up |
  | Post-call | A note: they're on call the day before, or have call the day after (#60, #62) |
  | Others asked too | A note: someone else asked for the same days |
  | Vacation blackout | A note: they're on call in a weekend next to it, and keep that call. For information: the weekends it would block |
- **Swaps.** Any days, including one day out of a weekend; both people confirm (the second one on the calendar, #75), and no scheduler approves them (the schedulers are emailed once one is confirmed); logged in `swaps` and the audit log. There are three kinds (#36): **Give away** (they take your day), **Ask for** (you take theirs, #35) and **Trade** (each takes a day from the other). A trade is one offer with one answer, so both sides move together or not at all. It can start from either person's day, and needn't be even: one day for two, or a day for a whole package. The pop-up says who takes what before it's sent. Someone can take a call on a day they're off. They're told which day they'd give up, and once they confirm, that day comes off their time off. The rest of it stays; a weekend opens only if the Monday or Friday next to it came off. A swap can't include a day that has passed. A request keeps all its days on record after a swap, but its tag on the calendar shows only on the days that are still theirs, and the person's own request says who has the others now.
- **Counts.** Weekdays are non-holiday Mon–Thu days. Weekends are Fri–Sun blocks, each day worth 1/3, so a split block is shared by days worked; a block crossing into the next year doesn't count (Fri Dec 31, 2027). Each day counts only in its own year. The counts beside the calendar are for the whole year of the month on screen, and the Counts page opens on that year (#66). A Monday holiday earns a holiday credit only; a Friday holiday earns a holiday credit and its weekend share. *Actual* = confirmed days; *anticipated* = confirmed plus approved commitments.

## Accounts

People create their own accounts on the sign-in page (name, initials, email, password). That files an **account request**; a scheduler approves it on the Approvals page. Approving links the account to existing initials (so JG keeps JG's commitments) or adds a new call taker. Until then the account sees only a "waiting for approval" screen: every table is readable only by accounts linked to a call taker. The one thing that can be read without signing in is someone's own calendar link (#10, below).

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
- It takes three optional extras: `link` (`#request=<id>`: the email's link then says "Open it on the calendar" and opens that request; `#swap=<id>`: the same words, and it opens that swap offer, #75; `#month=2027-02`: it says "Open February on the calendar" and opens that month, #7), `reply_to` (one address) and `contact` (initials, for the footer).
- It needs one Edge Function secret, `RESEND_API_KEY`: a Resend key with **Sending access** only, limited to `mail.orangeteelabs.com`.
- To see what happened to an email, look at **Emails** in Resend, or the function's logs in Supabase.

### Emails about requests, decisions and swaps (#6)

The heart of the app: someone sends a request on the calendar, and that emails the schedulers. A scheduler taps the link, the request opens on the calendar, and deciding it emails the requester right away. Any later change to that decision emails them too. No daily digest: there are few, and they matter now.

| When | Who is emailed | Setting that switches it off |
| --- | --- | --- |
| A request is sent (call, no call, vacation) | PC, PD and MW, except the requester: who, what, the whole package, the note, the rule notes the scheduler will see, and when it was sent | Each new request waiting for me |
| A request is approved or denied | The requester, with the scheduler's note | When one of my requests is approved or denied |
| A decision is overruled | The requester (what changed, and who changed it), and the scheduler whose decision it was | the same |
| A scheduler takes back days of a vacation (#54) | The person, once: which days, and any weekend that opened. Whoever approved those days, too | the same |
| Vacation days are put back (#54) | The person, and whoever had taken them back | the same |
| Someone asks to withdraw an approved request, or to give back vacation days (which days, and the weekend that opens, #40) | The schedulers, except the requester | When someone asks to withdraw an approved request |
| Its days are released, or kept | The requester | When one of my requests is approved or denied |
| A swap is offered (the subject says if it's a trade, #36), or cancelled | The other person | Swaps I'm part of |
| A swap is confirmed or declined | Whoever offered it | the same |
| A swap is confirmed | The schedulers who aren't in it | Swaps between other people, once confirmed |
| Someone signs up and files an account request | The schedulers | New account requests |
| An account request is approved | The new person, at the address they signed up with | none: it's a one-off |
| A month is saved that gives away someone's approved days (#32) | That person, and whoever approved the request | When one of my requests is approved or denied |

Not emailed, on purpose: a receipt for your own request (the calendar shows it in red at once); a request still waiting that's taken back; an "already handled" note to the other schedulers (the link shows who decided it); a denied account request. Nobody is emailed about their own action. Subjects start with `Call schedule:`.

- **Every swap email links to its offer (#75):** offered, cancelled, confirmed or declined. The link opens it on the calendar, where it's answered.
- **One helper.** Every app email goes through `public.email_person`, which sends only if the person has an address and hasn't unticked that email in Settings. Each action calls it itself, so fixing data in the SQL editor emails nobody.
- **A failed email never blocks an action.** If an email can't be put together or queued, the action still goes through, and the problem is kept in `email_problems` (read it in the SQL editor). Whether Resend delivered it shows in Resend's **Emails** page.
- **Replies.** Hitting Reply writes to whoever caused the email (the scheduler who decided, or the person who asked), if they've left **Let people reply to my emails** on in Settings. It's on unless they untick it. With it off, the email says to contact them, and their address isn't shared.
- **Email addresses are private.** A person's `email` and `notify` in `people` can be read only by that person and the schedulers (`contact_details()`); everything else in `people` is readable by everyone. The log keeps whole rows, so it's for the schedulers too, and what History shows from it (#8) never has an address in it.
- **Safety switch, until launch.** While it's on, every app email goes to MW's address instead, with `[for PC]` (whoever it was for) at the start of the subject and no reply-to, so nothing reaches a colleague by accident. The migration turns it **on**. Turning it off is a launch step (#2), in the SQL editor: `update public.email_safety set send_all_to = null;` Supabase's own sign-up and password emails aren't affected.
- **Trying it without emailing anyone.** `npm run practice` has an **Emails** button in the purple bar: every email the app would have sent, to whom, and how it looks, with links that open the request or swap offer in the practice copy. While it's open, new emails show up by themselves (#75). The checks read the same outbox (`net.sent`).
- **Putting it live** (only with Matt's go-ahead): deploy the updated `send-email` first (its extras are optional, so nothing breaks), then apply the migration, which turns the safety switch on before any action can email.
- **Putting the swap links live (#75)** (only with Matt's go-ahead), in this order: deploy the updated `send-email` first (the old one refuses a link to a swap, so that email wouldn't go out), then apply `20261224000001_swap_links.sql`, then publish soon after. Until the site is published, the link opens the app but not the offer, which is still answered on My requests.

### Reminders on the 10th and the 15th (#7)

Two emails a month, for the month whose requests are about to close (February's go out in January). Both go out at 7 AM Central, weekends and holidays included.

| When | Who is emailed | What it says | Setting that switches it off |
| --- | --- | --- | --- |
| Five days before the deadline (the 10th) | Every call taker | When requests close, and what they have so far for the month: call they're on, and requests waiting or approved. More than one is a numbered list. The link opens that month | Reminder that next month's requests are due |
| On the deadline (the 15th) | PC, PD and MW | Everything still waiting: what holds up the month first, then the rest. Or a short all clear, so no email means something is wrong. The link opens the first request they can decide, and **Next** goes through the others | Round-up of everything still waiting |

- **They follow the deadline.** Both days come from `settings.request_deadline_day`. If it moves, they move with it.
- **The job.** `pg_cron` runs `public.send_reminders()` every hour. Its clock is UTC, so the function goes by `today_local()` and `local_hour()`: 7 AM stays 7 AM when daylight saving changes.
- **Never twice, and a missed run catches up.** `reminders_sent` keeps who got which month's email. If the job was down, the reminder still goes out until requests close, and the round-up for five days after. To send someone's again, delete their row while it's still in that window.
- **Skipped:** the reminder, once every day of that month is on the finished schedule; and anyone who has left (`active_to`) or hasn't started (`active_from`).
- **People without a sign-in get them too,** with a line on how to sign up. Using the address already on their row in `people` links them right away. So show people the app before turning the safety switch off.
- **The safety switch** works as for every other email: MW gets each copy, marked with who it was for. Those count as sent, so turning the switch off later doesn't send them again.
- **Sending yourself a test,** on any day, in the SQL editor: `select public.test_reminder('10th');` or `select public.test_reminder('15th');`. It emails MW only, starts with `[test]`, is about the next month still open for requests, and doesn't count as the real one.
- **Trying it without emailing anyone:** `npm run practice` has **Send the 10th's reminder** and **Send the 15th's round-up** in the purple bar. Each sends the next open month's to everyone it goes to, as things stand in the practice copy, and shows the emails. They work as often as you like.
- **Did it run?** In the SQL editor: `select * from public.reminders_sent order by at desc;` for what went out, `select * from public.email_problems;` for what couldn't, and `select * from cron.job_run_details order by start_time desc limit 5;` for the job itself. To stop it: `select cron.unschedule('reminders');`
- **Putting it live** (only with Matt's go-ahead), in this order: deploy the updated `send-email` (the old one refuses links to a month), then apply the migration, which turns on `pg_cron` and starts the job. Until the site is published, the link opens the current month.

## Calendar on phones (#10)

**Settings → Calendar on your phone** gives each person a private link. They add it once to iPhone, Google Calendar or Outlook, and their own days show up there (Matt, Dec 24, 2026). It's one way: nothing can be changed from a phone's calendar.

| What's on it | What it says |
| --- | --- |
| Every day they're on call, holiday sign-ups and days on a month that isn't saved yet included | On call |
| Approved vacation | Vacation |
| A call request that's waiting, on the days with its red tag | Asked: call |
| A vacation request that's waiting | Asked: vacation |

- **Only your own days, from today on,** with no limit ahead. Each day is an entry of its own, all day, marked "free" so it doesn't block meetings.
- **Never on it:** no call (waiting or approved), weekends blocked by vacation, post-call days, swap offers, drafts, and anyone's name, note or address.
- **A day you asked to give back stays on** until a scheduler releases it. A day swapped away or taken back disappears, and a swapped day shows up on the other person's phone.
- **How soon a change shows is up to the calendar app, not us.** The link is right the moment a change is saved, but an iPhone or Outlook may take a day or more to look again. Settings says so: for the next two days, trust the Call Schedule.
- **The link is as good as a password.** Whoever has it sees that person's days without signing in, because calendar apps can't sign in. The database makes 64 random characters when someone first asks for a link, and only that person can read it back, through a function.
- **The `calendar_links` table never gets the log trigger.** `audit_log` keeps whole rows, so the links would be in the log. A check makes sure of it.
- **If something fails on our side, the link gives an error and never an empty calendar,** which would wipe the days off people's phones.

**Resetting a link,** if it got out or a phone is lost: **Settings → Reset my link → Reset it**. The old link stops showing any days at once, wherever it was added. When a calendar app next looks, all it gets is one entry: "This calendar link was turned off. Get a new one in Settings." Then copy the new link, add it to the calendar app, and remove the old calendar there. Each person resets their own. To turn off someone else's, delete it in the SQL editor, and they can make a new one: `delete from public.calendar_links where person_id = (select id from public.people where initials = 'XX');`

**When someone leaves,** their link stops by itself the day after their last day (`people.active_to`), with the same notice. Removing a person removes their link, ZZ's at launch included.

**Trying it:** `npm run practice` has **Phone calendar** in the purple bar. It shows what each person's phone would get, from the real function, and keeps up with changes while it's open. A real phone can't open a practice link. After a `git pull`, stop the practice copy (Ctrl+C) and start it again: the page picks up changed files by itself, but the server behind it only reads them when it starts. If it can't answer, the purple bar says so.

## Putting the history (#8), the calendar feed (#10), the number on My requests (#84) and the new words (#88) live

They're published together. Only with Matt's go-ahead, each step on its own, in this order:

1. Apply `20261224000002_history.sql`. The site as it was keeps working.
2. Apply `20261224000004_calendar_feed.sql`: the table, "my link", "reset", and the function that lists the days. Nothing uses them yet. (Its number comes after step 9's on purpose: neither needs the other.)
3. Deploy the `calendar` Edge Function with `verify_jwt` off. There's no key to add.
4. Try a real link before publishing: `npm run dev`, sign in, make a link in Settings, and add it to Google Calendar first, then an iPhone, then Outlook.com. Google accepts Supabase's address: Matt's call days showed up there on a computer and an Android phone (Dec 25, 2026). The phone needed a nudge, which is now in the steps in Settings: Refresh, or Sync turned on for that calendar. When the right days show, change one and see it change there too.
5. Apply `20261225000001_my_requests_number.sql` (#84). It has to go in before the publish: the new site asks for your changes each time it loads, and couldn't load without it. It only adds things, so the site as it was keeps working.
6. Apply `20261226000001_scheduler_and_chair_words.sql` (#88). It only changes the words in 8 messages, so the site as it was keeps working.
7. Paste the new sign-up email into Supabase: **Authentication → Emails → Confirm sign up**, from `supabase/templates/confirm-signup.html` (#88). It says "A scheduler then approves it", which is true already, so it can go in at any time, before or after the others.
8. Publish.
9. Apply `20261224000003_private_notes.sql` right after. Before the publish, it would stop the old site from loading.

## Staying up to date

The app looks for other people's changes once a minute while it's on screen, and right away when you come back to it (`CHECK_EVERY` in `src/App.jsx`). It stops while the tab is hidden, so a forgotten tab doesn't use up the free Supabase plan.

## Running it locally

```bash
cp .env.example .env
npm install
npm run dev
```

The two values in `.env.example` are public (they ship to every browser). Netlify has the same two as environment variables (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`).

### Practice copy

```bash
npm run practice
```

Opens the app on a throwaway copy of the schedule, with a purple bar that signs you in as any of the six. Use it to try something as PC or PD, or to see a change whose database part isn't live yet. January 2027 starts out finished, as it was on the real schedule on Dec 26, 2026; it doesn't follow later changes there. The other months of 2027 have only the holiday commitments, so there are months to build. It never touches the real schedule, and stopping it (Ctrl+C) forgets everything. `npm run dev` is the one that uses the real data.

### The demo page (#96, Matt, Dec 27, 2026)

**Try the demo** on the sign-in page opens call.orangeteelabs.com/demo: a practice copy that's already set up for showing the app to people. It needs no account and nothing installed, and nothing in it is real. Anyone with the link can open it, and it uses our real initials.

- **Everything runs inside the page.** The throwaway database the checks use also runs in a browser. The page builds it from `supabase/migrations`, so the demo has the same rules as the real app. That takes a few seconds, and about 19 MB of files the first time (fewer over the network, where the site compresses them).
- **Each person gets their own copy.** Nobody sees what anyone else does in theirs. Reloading the page starts it over.
- **It's always Mon Jan 11, 2027 there,** so requests for March stay open after they really close on Feb 15.
- **It opens signed in as JG, on January.** The purple bar switches people, as in the practice copy.

| Already there | What it shows |
| --- | --- |
| January and February finished | A normal month, with the counts beside it |
| Vacations: TC Tue Feb 16 – Fri Feb 19, JG Thu Feb 18 – Fri Feb 19 | Two people on vacation in the same box as the call taker |
| MW's request for call Tue Mar 9, waiting | JG asks for the same day, and the scheduler sees both |
| TC's vacation Wed Mar 31 – Thu Apr 1 | The weekend of Fri Mar 26 runs to Thu Apr 1, so TC is greyed out |
| PC's draft of March, with 11 days open | Finishing a month, and who can't take a day and why |
| JG offering Tue Feb 23 to both SC and TC | Only the first to confirm gets the day |

January is the practice copy's. February's and March's days and the requests are made up. 2026 is left out.

**It can't reach the real schedule or a real sign-in:**

- It's a separate build, into `dist/demo`. Its Supabase address, `demo.invalid`, can't exist, and the page answers those requests itself.
- The page also tells the browser to refuse anything it tries to send to another address (`connect-src 'self'` in `demo/index.html`). So it doesn't load the Inter font from Google either, and uses the computer's own font if Inter isn't installed.
- Its sign-in is never saved in the browser, so it can't touch a real one, or a demo open in another tab.

**Two things differ from the practice copy.** Switching people draws the app again and doesn't reload the page, because a reload would start the demo over. And **Send the 10th's reminder** sends March's: February is finished, so the app reminds nobody of it (#7).

**To try it before publishing:**

```bash
npm run build
npm run preview
```

Then open http://localhost:4173/demo/. Use only that address: http://localhost:4173 without `/demo/` is the real app, with the real data. `npm run dev` and `npm run practice` don't have the demo.

It goes on the site with the next Netlify publish, like everything else. `/demo` and `/demo/` both open it. The two rules for that in `netlify.toml` have to stay above the one for the real app.

## Checks that the rules still hold

`tests/` holds automatic checks of the rules above. GitHub runs them on every pull request and after every merge to `main`, and shows a green check or a red X for each part: **rules**, **build**, and **app in chrome / firefox / webkit / iphone**.

People use the schedule at work, at home and on their phones, so the app is checked in three browser engines, not just Chrome: **Chrome** (which also covers Edge, since Edge is Chrome underneath), **Firefox**, and **WebKit**, the engine inside Safari and every iPhone browser. The **iphone** run is WebKit as an iPhone 13 (390 px wide, touch, mobile), and it runs only the checks with `(phone)` in their name; those tap instead of clicking there. WebKit on Linux is close to Safari but not the same, so the app still gets a look on a real iPhone before launch (#2).

Once, in the repo folder (Windows PowerShell or any terminal):

```bash
npm install                                  # the packages in package.json
npx playwright-core install firefox webkit   # Playwright's own Firefox and WebKit, a few hundred MB; doesn't touch your own Firefox
```

Then:

```bash
npm test               # the rules, then the app in Chrome
npm run test:rules     # just the rules, in the database
npm run test:firefox   # the app in Firefox: the everyday run
npm run test:app       # the app in Chrome (or Edge, if there's no Chrome)
npm run test:webkit    # the app in WebKit (Safari's engine)
npm run test:iphone    # the (phone) checks, as an iPhone, in WebKit
npm run test:browsers  # all four, one after another, with a summary of which passed
```

Run `npm run test:browsers` before pushing anything that touches pop-ups, layout or forms. To run only some checks, add a part of their name: `npm run test:firefox -- --test-name-pattern="keyboard"`.

They build a throwaway database from `supabase/migrations/`, so they never touch the real schedule, and they use no Netlify credits. They pretend today is Dec 16, 2026, so they mean the same thing whenever they run. They open the site as it's published, the demo page included, built once at the start of each run (`tests/support/site.js`), so a page is 8 files to load and not 64. On a slow GitHub machine, those 64 took Firefox more than 10 seconds late in a run, and checks failed (#88). The practice copy runs from the code, and so do its checks.

| What's checked | Where |
| --- | --- |
| Weekend and holiday packages, a Monday or Thursday bringing its weekend, deadlines, weekends at a month's edge, any scheduler deciding, nobody deciding their own, overruling, blocked weekends, no call on a day off, waiting requests first, swaps, what's past is past, each note for the scheduler, one request per day, counts, the app and database agreeing on every deadline and count credit of 2027 (#70), the 2026 schedule (#66: every day, the confirmed totals, nothing added to 2027), building and saving a month (which days it covers, the app and database agreeing on every package of 2027, on which requests to decide first (#72) and on each person's days in each month (#74), private drafts, every day filled, giving away an approved day and the emails it sends, days from a swap, saving again), every email (#6: who gets it, what it says, its link and reply-to, Settings switching it off, nothing about your own action, the safety switch, a failed email not blocking anything, addresses kept private), the practice outbox showing what `send-email` really sends (#70), the two reminders (#7: the day and hour in winter and summer, who gets them, what they list, never twice, catching up, following the deadline, a whole year of them, Settings, no sign-in, the test email), someone else's day as a swap and not a request (#35: refused requests, asking for one day or the package, after the deadline, the emails either way round), trades (#36: both sides or neither, uneven ones, time off on either side), the link in every swap email and who can acknowledge an answer (#75), post-call (#60, #62: which days each kind of day closes, saving a month, requests, two weekends in a row, notes, swaps, across months, each kind of holiday, the app and database agreeing), vacation (#40: a list of days with gaps, which weekends each day blocks, holidays, the app and database agreeing, call next to it, post-call days, withdrawing a call first, giving back single days, the emails), a scheduler taking vacation back (#54: who can, which days, weekends, PD's last word, putting back, the emails, the log), the calendar feed (#10: read with a separate calendar reader and compared with the app for all six people, what's never on it, giving back, swaps, drafts, wrong, reset and expired links, a failure on our side, the secret never in the log), the number on My requests (#84: each kind of change, who hears about it and in what words, what isn't one, what each line is waiting for, Current or History before and after its last day, a line coming back, the order, the whole trail with its times and for whom, one Acknowledge, starting at zero, the tables closed), the history (#8: each kind of change in words, which card it's on, the order, who else asked, a month and a day, loads, saved months, what's left out, who can read notes, accounts and the log, nothing for an account still waiting), the Rules page (#9: each rule's example, acted out), one set of names for people (#88: no message from the database, on screen or in a sign-up email uses the old words), who can get in | `tests/rules.test.js` |
| The same things as people see them: warnings, buttons that stay off, the calendar, the counts following the year on screen (#66), requesting, deciding from a tag on the calendar (outline, sent time, counts before and after, green, purple or gone, Next, withdrawals, the Approvals list and links, keyboard and phone), requests for the same day (#72: the first one on top, whose came before whose), overruling and swapping, signing up for a holiday, creating an account, the month it opens on, tags after a swap, what each weekend request covers, the notes on an approval card, a Monday or Thursday bringing its weekend, past days, asking for vacation on the calendar (#40: each day clicked once and again to take it out, gaps, across months, after the deadline, adding days, next to a weekend on call, on a day with approved call, giving days back one at a time, keyboard and phone), vacation pills (#73: red with "not sent" until Send and gone after Cancel, Esc or another click, never two at once while sending, blue for each person once approved, while building too), taking someone's vacation back and putting it back (#54: the tick list, PD's last word, on call since, from a greyed-out name while building, keyboard and phone), building a month (a package from one click, counts after each click, Undo, just one day, greyed-out people, approved days kept, the draft private and kept, Save and its refusals, each person's days that month in the counts and the picker, the pop-up beside its day and off the counts, dragging it, the keyboard alone (#74), phone), emails (#6: a link opening its request after signing in, a link to one already decided or withdrawn, Settings and the reply checkbox, the practice outbox), the reminders (#7: the link to a month, the days named in Settings, which are the days the job really sends on (#70), the practice buttons), your calendar link in Settings (#10: making, copying, resetting, after your last day) and the practice copy's Phone calendar, the number on My requests (#29, #84: New for one visit, Acknowledge, every step with its time for both people of a swap, a change while the page is open, two devices, marking that fails, never answered, each kind of news), a day someone else has and asking them to swap (#35), trades from either person's day (#36), a swap offer on the calendar (#75: from My requests and from its email, across two months, passed, already answered, while building, dragging the pop-up off a day it covers, the answer on My requests until it's acknowledged, both emails in the practice outbox, keyboard and phone), post-call (#60, #62: greyed out while building, asking, the scheduler's note, the swap warnings, who's off in the day pop-up), the Rules page (#9: links both ways, keyboard and phone), who the top of the page says is a scheduler or the chair (#88), the History page and a day's history (#8: cards, going to a competing request, one person or kind, every month, notes that never reach anyone else's browser, phone), the month on paper (#12: every month of 2027 and a four-week one on one page with up to five people off on a day, nothing cut off or on top of something else, how big the letters are, what's on it and what isn't, a draft and an unfinished month, the time it was printed, Ctrl+P, other pages left alone; in Chrome it reads the real PDF too). In Chrome, Firefox and WebKit | `tests/app.test.js` |
| The How to page (#88): each of the 15 tasks followed step by step, once on a computer and once on a phone, clicking the names in `src/howTo.js`, with every name in its steps found on the screen; the page itself, for everyone, in the menu's order; one step at a time by mouse and keyboard, with the right picture for the screen, and no picture loading before its step is on screen; every picture opening; each "why" link to its rule and back; "First time here?" signed out; the page at 390 and 360 px; the menu on one line at 1280 px with both numbers on it | `tests/app.test.js`, the checks that start with `How to` and the ones after them; the pictures matching their steps is in `tests/rules.test.js` |
| On a phone, by tapping: signing in, the calendar (this month, next and previous, no sideways scrolling), the phone layout (#11: a busy month at 390 and 360 px with every day on the screen and no tag cut off, where the month starts, the last week left out or kept, the Menu button and its number, the bar while building, with each person's days that month (#74), saving and being refused, the Counts page's two tables, buttons at least 44 px tall, `styles.css` and `src/phone.js` agreeing on the width), the day pop-up as a sheet that keeps the day in view, sending a request, deciding, requests for the same day (#72: on top and by initials, at 390 and 360 px), a swap offer from My requests to the calendar (#75: at 390 and 360 px), My requests with a line of every kind and its History (#84: at 390 and 360 px), printing the month (#12: the button, and the page either way up), the History page and a day's history (#8: at 390 and 360 px), your calendar link (#10: at 390 and 360 px), building a month, asking for vacation across months, vacation pills at 390 and 360 px (#73: picked, sent, approved, two people on a day someone is on call, while building), taking days back. In the iphone run | `tests/app.test.js`, the checks named `(phone)` |
| The demo page (#96): February and January fit the rules and take no day from anyone, and everything it starts with is there, without 2026 | `tests/rules.test.js` |
| The built demo page, in every browser: the link on the sign-in page, on a computer and a phone, whatever the date is; the presentation from start to finish (two people asking for Tue Mar 9, who's greyed out and when, saving March, the day offered to two people); every button in the purple bar; what it says when it can't start; nothing sent to any other address; a real sign-in in the same browser left alone; none of the demo in the real app's files | `tests/app.test.js`, the checks that end with `(#96)` |
| A screenshot tour in each browser: the calendar, an open day pop-up, the approval card on a red tag, the build bar (on the iPhone: the calendar, the bottom sheet, the build bar, and the phone layout at 390 and 360 px (#11)), the email pictures (#6): the practice outbox, a link before and after signing in, a link to a request already decided, Settings, the menu with swaps waiting (#29), asking to swap for someone's day (#35), a swap offer on My requests and on the calendar (#75), My requests with a line of every kind (#84), the month's days while building (#74), and the printed page (#12: in Chrome, the PDF too) | `tests/app.test.js`, saved to `tests/screenshots/tour/<browser>/` |
| The throwaway database, the built site the checks open, the stand-in for Supabase, the real `send-email` function with a stand-in for Resend, and the real `calendar` function (#10). `build-database.js` and `answer-requests.js` also run in the demo page | `tests/support/` |

**When you change a rule, change its check, and `src/rules.js` if it's on the Rules page, in the same pull request.** A new rule gets a new check. If a check goes red and the rule wasn't meant to change, the code is wrong, not the check.

**When you change a screen, change its steps in `src/howTo.js` in the same pull request, and run `npm run pictures` (#88).** A renamed button makes a How to check fail. A new step that comes between two others may not, so read that task again. A new task needs a check of its own, `checkTask` in `tests/app.test.js`, and a walk for its pictures in `scripts/how-to-pictures.js`.

- **Rules that exist twice.** The database enforces a rule, and a copy in JavaScript shows it. The emails' look has a copy too. `grep -rni "mirror" src supabase` finds them. 14 of the 23 have a check comparing the two; each of the others gets one when its rule next changes (#70).
- **Known bugs** are listed too, each with its issue number. They stay green until the bug is fixed. Then the check turns red and tells you how to make it guard the fix.
- If an app check fails, `tests/screenshots/<browser>/` (e.g. `tests/screenshots/firefox/`) shows every open page.
- Every run also saves the screenshot tour to `tests/screenshots/tour/<browser>/`, to see the app in each browser before merging.
- On GitHub, open the pull request's **Checks** tab (or a run under **Actions**), click **Summary**, and scroll to **Artifacts**: `tour-chrome`, `tour-firefox`, `tour-webkit` and `tour-iphone` are there on every run, and `screenshots-<browser>` when a check failed in that browser. Each downloads as a zip.
- To watch the browser do it, set `SHOW_BROWSER=1` first (PowerShell: `$env:SHOW_BROWSER=1`).
- The check that two things can't go through at the same moment needs a real Postgres server, so it's skipped on your computer and runs on GitHub.

## Merging

`main` is locked on GitHub (#70): a pull request can be merged only when the six checks above are green on its latest commit. Nothing else is required. Matt does code reviews himself, when he wants one. The lock is under **Settings → Branches** on GitHub, where it can also be switched off. GitHub offers it free on public repos only.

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

- Schedule optimizer (Phase 4) and the admin fairness-statistics view.
