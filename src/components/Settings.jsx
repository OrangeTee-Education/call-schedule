import { useState } from 'react'
import { rpc } from '../supabase.js'

// Every email is on unless switched off here. Emails start once the email service is connected.
const FOR_EVERYONE = [
  ['decisions', 'When one of my requests is approved or denied'],
  ['reminder_10th', 'Reminder on the 10th that next month\'s requests are due'],
  ['swaps', 'Swaps I\'m part of, and swaps confirmed'],
]
const FOR_SCHEDULERS = [
  ['new_requests', 'Each new request waiting for me'],
  ['roundup_15th', 'Round-up on the 15th of everything still waiting'],
  ['withdrawals', 'When someone asks to withdraw an approved request'],
]

export default function Settings({ data, reload }) {
  const me = data.me
  const [notify, setNotify] = useState(me?.notify ?? {})
  const [saved, setSaved] = useState('')
  if (!me) return <p className="muted">Your sign-in isn't linked to a call taker yet.</p>
  const scheduler = ['call_scheduler', 'vacation_scheduler', 'admin'].some((r) => data.myRoles.has(r))
  const options = scheduler ? [...FOR_EVERYONE, ...FOR_SCHEDULERS] : FOR_EVERYONE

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

  return (
    <div className="stack narrow">
      <h1 className="month-title">Settings</h1>
      <div className="card">
        <h2>Email notifications</h2>
        <p className="muted small">Emails go to {me.email ?? 'your address'}. They'll start once email sending is set up; your choices are saved now.</p>
        <fieldset className="checks">
          <legend className="sr">Emails to receive</legend>
          {options.map(([key, label]) => (
            <label key={key}>
              <input type="checkbox" checked={notify[key] !== false} onChange={(e) => toggle(key, e.target.checked)} /> {label}
            </label>
          ))}
        </fieldset>
        {saved && <p className="muted small" role="status">{saved}</p>}
      </div>
    </div>
  )
}
