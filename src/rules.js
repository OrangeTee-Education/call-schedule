// What the Rules page says (#9): 13 rules in three areas, each with an example on real 2027 dates.
// A rule is here if someone needs to know it before they click. What the app explains when it comes up stays off.
// The example days come from the same functions the calendar uses, so an example can't drift from the app, and
// tests/rules.test.js checks each rule against the database. Change a rule: change it here too, and its check.
// Rules name positions, not people, and the people in the examples are made up.
import { addDays, blockedWeekendDays, dayCredit, dayList, daysBetween, daysDeadline, packageDays, short } from './dates.js'
import { postCallDays } from './postCall.js'

// Tags on an example day: [look, who, what]. The looks are in styles.css (.ex-tag).
const put = (marks, days, ...tag) => { for (const d of days) (marks[d] ??= []).push(tag); return marks }
const call = (marks, days, who) => put(marks, days, 'call', who, 'call')
const vacation = (marks, days, who) => put(marks, days, 'vacation', who, 'vacation')
const off = (marks, days, who, what = 'no call') => put(marks, days, 'off', who, what)

// The days in a sentence: "Mon Apr 12, Fri Apr 16 – Sun Apr 18 and Thu Apr 22".
const list = (days) => dayList(days).replace(/, (?=[^,]*$)/, ' and ')

const WEEK_OFF = daysBetween('2027-04-12', '2027-04-16') // the vacation week in the examples, Mon–Fri

// `example(data)` gives the first day shown (a Sunday), how many weeks, the tags on each day, and what it says.
export const AREAS = [
  { name: 'Call and no call', rules: [
    { id: 'weekend', title: 'A weekend is a package.',
      text: 'One person takes Friday to Sunday, plus the Monday before and the Thursday after.',
      example({ holidays }) {
        const days = packageDays('2027-04-16', holidays)
        return { from: '2027-04-11', weeks: 2, marks: call({}, days, 'AA'),
          says: `AA asks for the weekend of Fri Apr 16 and gets ${list(days)}: ${days.length} days in all. A no-call request for that weekend covers only ${list(packageDays('2027-04-16', holidays, 'no_call'))}.` }
      } },
    { id: 'holiday', title: 'Holidays go with their weekend.',
      text: 'A Monday or Friday holiday is part of that weekend. Thanksgiving runs Thursday to Sunday. Veterans Day stands alone.',
      example({ holidays }) {
        const days = packageDays('2027-07-05', holidays)
        return { from: '2027-06-27', weeks: 2, marks: call({}, days, 'AA'),
          says: `Independence Day falls on a Sunday in 2027, so it's observed on Mon Jul 5 and joins that weekend: ${list(days)}, ${days.length} days in all. The Monday before is included because it evens out everyone's hours that week.` }
      } },
    { id: 'post-call', title: "You're off the day after a call.",
      text: 'A Thursday call means the whole weekend off. Outside a weekend, you only work back-to-back calls if you choose to.',
      example({ holidays }) {
        const [a, b] = ['2027-04-13', '2027-04-15'].map((d) => postCallDays(d, holidays))
        const marks = off(call({}, ['2027-04-13'], 'AA'), a, 'AA', 'off')
        return { from: '2027-04-11', weeks: 2, marks: off(call(marks, ['2027-04-15'], 'BB'), b, 'BB', 'off'),
          says: `AA is on call Tue Apr 13, so AA is off ${list(a)}. BB is on call Thu Apr 15, so BB is off ${list(b)} and can't be given that weekend.` }
      } },
    { id: 'deadline', title: 'Ask by the 15th.',
      text: 'Requests for call or no call close on the 15th of the month before.',
      example(data) {
        const last = daysDeadline(['2027-04-07'], data)
        return { from: '2027-03-14', weeks: 4, marks: put(put({}, [last], 'ask', '', 'last day to ask'), ['2027-04-07'], 'call', 'AA', 'call'),
          says: `AA wants call on Wed Apr 7. The request has to be in by ${short(last)}.` }
      } },
    { id: 'fills', title: 'The scheduler fills the rest.',
      text: 'The call scheduler assigns the days nobody asked for, working around approved time off.',
      example({ holidays }) {
        const shown = daysBetween('2027-04-11', '2027-04-24')
        const marks = {}
        for (const [friday, who] of [['2027-04-09', 'BB'], ['2027-04-16', 'AA'], ['2027-04-23', 'CC']]) {
          call(marks, packageDays(friday, holidays).filter((d) => shown.includes(d)), who)
        }
        const open = shown.filter((d) => !marks[d])
        return { from: shown[0], weeks: 2, marks: put(marks, open, 'open', '', 'open'),
          says: `AA, BB and CC have the weekends. The call scheduler assigns the days that are left: ${list(open)}.` }
      } },
    { id: 'swap', title: 'After that, swap.',
      text: 'You can swap any day, even one day of a weekend, right up to the day itself. You both agree in the app, and no scheduler has to approve.',
      example({ holidays }) {
        const days = packageDays('2027-04-16', holidays)
        return { from: '2027-04-11', weeks: 2, marks: call(call({}, days.filter((d) => d !== '2027-04-17'), 'AA'), ['2027-04-17'], 'BB'),
          says: 'BB takes just Sat Apr 17 from AA, and AA keeps the other days. BB gets credit for a third of that weekend, and AA for two thirds.' }
      } },
  ] },
  { name: 'Vacation', rules: [
    { id: 'any-time', title: 'Ask any time.',
      text: "Vacation has no deadline, and the days don't have to be in a row.",
      example(data) {
        const days = ['2027-04-13', '2027-04-15']
        return { from: '2027-04-04', weeks: 2, marks: vacation(put({}, ['2027-04-06'], 'ask', 'AA', 'asks'), days, 'AA'),
          says: `On Tue Apr 6, AA asks for ${list(days)} off. Call requests for those days closed on ${short(daysDeadline(days, data))}, but vacation can still be asked for.` }
      } },
    { id: 'weekends-off', title: 'The weekend next to it is off too.',
      text: 'A Monday off covers the weekend before. A Friday off covers the weekend after.',
      example() {
        const blocked = blockedWeekendDays(WEEK_OFF)
        return { from: '2027-04-04', weeks: 3, marks: off(vacation({}, WEEK_OFF, 'AA'), blocked, 'AA'),
          says: `AA is on vacation ${list(WEEK_OFF)}, so AA isn't put on call ${list(blocked)}.` }
      } },
    { id: 'call-first', title: 'Already on call? Take care of that first.',
      text: 'Swap the call, or ask to withdraw it before the deadline. Then ask for the vacation.',
      example() {
        const day = '2027-04-13'
        return { from: '2027-04-11', weeks: 1, marks: put(call({}, [day], 'AA'), WEEK_OFF.filter((d) => d !== day), 'vacation', 'AA', 'wants off'),
          says: `AA wants ${list(WEEK_OFF)} off, but has call on ${short(day)}. AA finds someone to take that day, then asks for the week.` }
      } },
    { id: 'approved', title: "Approved means you're off.",
      text: "The schedule is made around your vacation. If anything about it changes, you're emailed.",
      example({ holidays }) {
        const shown = daysBetween('2027-04-11', '2027-04-17')
        const marks = {}
        for (const [friday, who] of [['2027-04-09', 'BB'], ['2027-04-16', 'CC']]) call(marks, packageDays(friday, holidays).filter((d) => shown.includes(d)), who)
        call(call(marks, ['2027-04-13'], 'BB'), ['2027-04-14'], 'CC')
        return { from: shown[0], weeks: 1, marks: vacation(marks, WEEK_OFF, 'AA'),
          says: "AA's vacation is approved, so BB and CC cover the week." }
      } },
    { id: 'give-back', title: 'You can give days back.',
      text: 'Give back one day or all of them. You stay off until a scheduler releases the day.',
      example() {
        const day = '2027-04-16'
        const left = WEEK_OFF.filter((d) => d !== day)
        const still = blockedWeekendDays(left)
        const opens = blockedWeekendDays(WEEK_OFF).filter((d) => !still.includes(d))
        const marks = off(vacation({}, left, 'AA'), still, 'AA')
        return { from: '2027-04-04', weeks: 3, marks: put(put(marks, [day], 'ask', 'AA', 'gives back'), opens, 'open', '', 'opens'),
          says: `AA gives back ${short(day)}. Once a scheduler releases it, AA can also be put on call ${list(opens)}, because that Friday was what covered the weekend.` }
      } },
  ] },
  { name: 'Everything', rules: [
    { id: 'who-decides', title: 'Who decides.', schedulers: true,
      text: "The call scheduler handles call and no call. The vacation scheduler handles vacation. Either can cover for the other, and nobody decides their own request. If there's a dispute, the chair has the final decision.",
      example: () => ({ from: '2027-04-11', weeks: 1, marks: put(put({}, ['2027-04-14'], 'ask', 'AA', 'call'), ['2027-04-14'], 'ask', 'BB', 'call'),
        says: 'AA and BB both ask for call on Wed Apr 14. The call scheduler sees who asked first, approves one and denies the other. AA and BB each get an email.' }) },
    { id: 'counts', title: 'How call is counted.',
      text: 'Every day on call adds one to your total. It also goes in a bin: weekdays (Monday to Thursday), weekends (Friday to Sunday) or holidays. A Friday holiday counts as both a holiday and part of the weekend.',
      example({ holidays }) {
        const days = packageDays('2027-06-18', holidays)
        const sum = (k) => Math.round(days.reduce((t, d) => t + dayCredit(d, holidays)[k], 0) * 100) / 100
        const n = (k, one) => `${sum(k)} ${one}${sum(k) === 1 ? '' : 's'}`
        return { from: '2027-06-13', weeks: 2, marks: call({}, days, 'AA'),
          says: `AA works the Juneteenth weekend, observed on Fri Jun 18. That's ${n('weekdays', 'weekday')}, ${n('weekend_blocks', 'weekend')} and ${n('holidays', 'holiday')}. The total is ${n('total', 'day')}, because the Friday goes in two bins.` }
      } },
  ] },
]

// Every rule with its number, 1 to 13, in the order of the page.
export const RULES = AREAS.flatMap((a) => a.rules).map((r, i) => ({ ...r, n: i + 1 }))

// The weeks an example shows, each a list of seven days.
export const exampleWeeks = ({ from, weeks }) =>
  Array.from({ length: weeks }, (_, w) => Array.from({ length: 7 }, (_, d) => addDays(from, w * 7 + d)))
