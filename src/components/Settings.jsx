import { useState } from 'react'
import { rpc } from '../supabase.js'
import CalendarLink from './CalendarLink.jsx'
import { addDays, parse, requestDeadline, todayIso } from '../dates.js'

// Every email is on unless switched off here (a missing key means on). The database checks these before each email
// (public.email_person), so unticking one stops it straight away.
const FOR_EVERYONE = [
  ['decisions', 'When one of my requests is approved or denied, or a decision on it changes'],
  ['reminder_10th', (d) => `Reminder that next month's requests are due, five days before (the ${d.reminder})`],
  ['swaps', 'Swaps I\'m part of'],
]
const FOR_SCHEDULERS = [
  ['new_requests', 'Each new request waiting for me'],
  ['roundup_15th', (d) => `Round-up of everything still waiting, on the day requests are due (the ${d.deadline})`],
  ['withdrawals', 'When someone asks to withdraw an approved request'],
  ['others_swaps', 'Swaps between other people, once confirmed'],
  ['new_accounts', 'New account requests'],
]

const nth = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : { 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')

// The days of the month the two reminder emails go out (#7), from the deadline day for next month. Mirrors send_reminders.
function reminderDays(settings) {
  const today = todayIso()
  const next = addDays(`${today.slice(0, 7)}-28`, 7) // a day in next month
  const deadline = requestDeadline(next, settings[Number(next.slice(0, 4))]?.request_deadline_day ?? 15)
  return { deadline: nth(parse(deadline).getDate()), reminder: nth(parse(addDays(deadline, -5)).getDate()) }
}

export default function Settings({ data, reload }) {
  const me = data.me
  const [notify, setNotify] = useState(me?.notify ?? {})
  const [saved, setSaved] = useState('')
  if (!me) return <p className="muted">Your sign-in isn't linked to a call taker yet.</p>
  const scheduler = ['call_scheduler', 'vacation_scheduler', 'admin'].some((r) => data.myRoles.has(r))
  const options = scheduler ? [...FOR_EVERYONE, ...FOR_SCHEDULERS] : FOR_EVERYONE

  const days = reminderDays(data.settings)

  async function toggle(key, on) {
    const next = { ...notify, [key]: on }
    setNotify(next)
    try {
      await rpc('update_my_notifications', { p_notify: next })
      setSaved('Saved.')
      reload()
    } catch (e) {
      setSaved(e.message)
    }
  }
  const box = (key, label) => (
    <label key={key}>
      <input type="checkbox" checked={notify[key] !== false} onChange={(e) => toggle(key, e.target.checked)} /> {label}
    </label>
  )

  return (
    <div className="stack narrow">
      <h1 className="month-title">Settings</h1>
      <div className="card">
        <h2>Email notifications</h2>
        <p className="muted small">Emails go to {me.email ?? 'your address'}.</p>
        <fieldset className="checks">
          <legend className="sr">Emails to receive</legend>
          {options.map(([key, label]) => box(key, typeof label === 'function' ? label(days) : label))}
        </fieldset>
      </div>
      <div className="card">
        <h2>Replies</h2>
        <fieldset className="checks">
          <legend className="sr">Replies</legend>
          {box('replies', 'Let people reply to my emails')}
        </fieldset>
        <p className="muted small">
          {notify.replies !== false
            ? `When something you do sends someone an email, hitting Reply writes to you. Replies go to ${me.email ?? 'your address'}.`
            : 'Emails you cause say to contact you, but hitting Reply goes nowhere, and your address isn\'t shared.'}
        </p>
      </div>
      {saved && <p className="muted small" role="status">{saved}</p>}
      <CalendarLink me={me} />
    </div>
  )
}
