import { useEffect, useRef, useState } from 'react'
import { calendarLink, rpc } from '../supabase.js'
import { short, todayIso } from '../dates.js'

// Your own calendar link (#10): make it, copy it, reset it, and how to add it to a phone. Settings asks the database for
// it when it opens. It isn't in fetchAll (App.jsx), which loads again every minute: it's as good as a password.
const STEPS = [
  ['iPhone', [
    'Copy your link on the iPhone itself.',
    'Open the Calendar app and tap Calendars, at the bottom.',
    'Tap Add Calendar, then Add Subscription Calendar.',
    'Paste the link and follow the steps to subscribe.',
  ]],
  ['Google Calendar', [
    "Use a computer: Google's phone app can't add a link. It shows up on your phone afterwards.",
    'Open calendar.google.com.',
    'Next to Other calendars, click +, then From URL.',
    'Paste the link and click Add calendar.',
    'Not on your phone? In its Calendar app, tap the three lines, then Refresh. Still missing? Tap Settings there, tap this calendar, and turn on Sync.',
  ]],
  ['Outlook', [
    'Open the calendar at outlook.com, or in Outlook on the web.',
    'Click Add calendar, then Subscribe from web.',
    'Paste the link, give it a name, and click Import.',
  ]],
]

export default function CalendarLink({ me }) {
  const [secret, setSecret] = useState(undefined) // undefined while loading, null if there's no link yet
  const [asking, setAsking] = useState(false) // to make sure about a reset
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState(null) // { ok, text, at }: `at` is 'reset' when it belongs by that button, not by the link
  const box = useRef(null)
  const left = me.active_to && me.active_to < todayIso() // calendar_days in the database decides; this only says so

  useEffect(() => {
    let here = true
    rpc('my_calendar_link').then((s) => here && setSecret(s), (e) => here && setMsg({ ok: false, text: `Couldn't load your link: ${e.message}` }))
    return () => { here = false }
  }, [])

  async function run(fn, args, done, at) {
    setBusy(true); setMsg(null)
    try {
      setSecret(await rpc(fn, args))
      setAsking(false)
      setMsg({ ok: true, text: done })
      box.current?.focus() // after a reset, back up to the new link
    } catch (e) {
      setMsg({ ok: false, text: e.message, at })
    }
    setBusy(false)
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(calendarLink(secret))
      setMsg({ ok: true, text: 'Copied.' })
    } catch { // some workplace browsers don't allow it
      box.current.select()
      setMsg({ ok: false, text: "This browser won't copy it for you. The link is selected, so copy it yourself." })
    }
  }

  const said = msg && <p className={msg.ok ? 'ok' : 'error'} role="status">{msg.text}</p>

  return (
    <section className="card" aria-label="Calendar on your phone">
      <h2>Calendar on your phone</h2>
      <p className="muted small">
        Your own call days, approved vacation and waiting requests, in the calendar app you already use. You add a private link
        once. It's one way: nothing can be changed from there.
      </p>
      {left ? <p className="small">Your last day on the schedule was {short(me.active_to)}, so your calendar link is off.</p> : <>
        {secret === null && (
          <div className="btn-row">
            <button className="btn primary" disabled={busy} onClick={() => run('my_calendar_link', { p_make: true }, 'Your link is ready.')}>Make my link</button>
          </div>
        )}
        {secret && <>
          <div className="link-row">
            <input ref={box} readOnly aria-label="Your calendar link" value={calendarLink(secret)} onFocus={(e) => e.target.select()} />
            <button className="btn primary" onClick={copy}>Copy</button>
          </div>
          {msg?.at !== 'reset' && said}
          <p className="small">Keep it to yourself: anyone who has it can see your days without signing in.</p>
          <p className="small"><b>Changes can take a day or more to show. For the next two days, trust the Call Schedule.</b></p>
          <div>
            {STEPS.map(([app, steps]) => (
              <details key={app} className="how-to">
                <summary>Add it to {app}</summary>
                <ol>{steps.map((s) => <li key={s}>{s}</li>)}</ol>
              </details>
            ))}
          </div>
          {!asking && <button className="link-btn" onClick={() => { setAsking(true); setMsg(null) }}>Reset my link</button>}
          {asking && (
            <div className="confirm" role="group" aria-label="Reset your link?">
              <p>Reset your link? The old one stops showing your days, everywhere you or anyone else added it. You'd then add the new one in its place.</p>
              <div className="btn-row">
                <button className="btn danger" disabled={busy} onClick={() => run('reset_calendar_link', {}, 'This is your new link. Add it to your calendar app again, and remove the old calendar there.', 'reset')}>Reset it</button>
                <button className="btn" autoFocus onClick={() => setAsking(false)}>Keep it</button>
              </div>
              {msg?.at === 'reset' && said}
            </div>
          )}
        </>}
      </>}
      {!secret && said}
    </section>
  )
}
