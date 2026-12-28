import { useEffect, useState } from 'react'
import { supabase } from '../supabase.js'
import { emailLook } from '../emailLook.js'
import { short } from '../dates.js'

// Only in the practice copy (npm run practice) and the demo page (#96): says nothing here is real, and switches between the
// six people. `onSwitch` is the demo's way of showing the next person: a reload would start the demo over.
// Emails lists every email the app would have sent (#6), newest first, the way each would arrive. Nothing is sent. While
// it's open it looks for new ones every couple of seconds (#75), so an offer declined under it shows up by itself.
// Phone calendar shows what each person's phone would get right now (#10), and keeps looking the same way.
// If the server behind it can't answer, the bar says so and what to do. The likely reason: it was started before an
// update. The page picks up changed files by itself, but the server only reads them when it starts.
const ask = async (what, body) => {
  const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/practice/${what}`, { method: 'POST', body: body && JSON.stringify(body) })
  if (!res.ok) throw new Error(`practice/${what} failed: ${res.status}`)
  return res.json()
}

export default function PracticeBar({ onSwitch }) {
  const [who, setWho] = useState('')
  const [outbox, setOutbox] = useState(null) // null while closed
  const [phones, setPhones] = useState(null) // null while closed, then what each phone would get
  const [stuck, setStuck] = useState(false) // the server couldn't answer
  useEffect(() => { supabase.auth.getSession().then(({ data }) => setWho(data.session?.user.email?.split('@')[0].toUpperCase() ?? '')) }, [])
  async function signIn(initials) {
    await supabase.auth.signInWithPassword({ email: `${initials.toLowerCase()}@test`, password: 'practice' })
    if (!onSwitch) return window.location.reload()
    setWho(initials); close(); onSwitch()
  }
  // Gives the answer to `then`, or says that there wasn't one.
  const get = (what, then, body) => ask(what, body).then((now) => { setStuck(false); then(now) }, () => setStuck(true))
  function close() {
    setOutbox(null); setPhones(null); setStuck(false)
  }
  function openOutbox() {
    setPhones(null)
    return get('outbox', setOutbox)
  }
  function openPhones() {
    setOutbox(null)
    return get('calendar', setPhones)
  }
  const isOpen = outbox !== null
  const phonesOpen = phones !== null
  useEffect(() => {
    if (!isOpen) return
    const timer = setInterval(() => get('outbox', (now) => setOutbox((was) => (was && now[0]?.id !== was[0]?.id ? now : was))), 2000)
    return () => clearInterval(timer)
  }, [isOpen])
  useEffect(() => {
    if (!phonesOpen) return
    const timer = setInterval(() => get('calendar', (now) => setPhones((was) => was && now)), 2000)
    return () => clearInterval(timer)
  }, [phonesOpen])
  // The two monthly emails (#7), without waiting for the date: sends the next open month's, then shows them.
  const remind = (which) => get('reminder', openOutbox, { which })
  return (
    <>
      <div className="practice" role="region" aria-label="Practice copy">
        <b>Practice copy: nothing here is real.</b> Sign in as
        {['MW', 'PC', 'PD', 'JG', 'SC', 'TC'].map((p) => (
          <button key={p} aria-pressed={who === p} onClick={() => signIn(p)}>{p}</button>
        ))}
        <button className="remind-btn" onClick={() => remind('10th')}>Send the 10th's reminder</button>
        <button onClick={() => remind('15th')}>Send the 15th's round-up</button>
        <button className="outbox-btn" aria-expanded={isOpen} onClick={() => (isOpen ? close() : openOutbox())}>
          Emails
        </button>
        <button className="phones-btn" aria-expanded={phonesOpen} onClick={() => (phonesOpen ? close() : openPhones())}>Phone calendar</button>
      </div>
      {stuck && (
        <p className="outbox error" role="alert">
          {onSwitch ? "The demo couldn't answer that. Reload this page to start it over." : `The practice copy couldn't answer that. It may have
          been started before an update. In its terminal, press Ctrl+C, run npm run practice again, and reload this page.`}
        </p>
      )}
      {outbox && <Outbox emails={outbox} onClose={close} stay={Boolean(onSwitch)} />}
      {phones && <PhoneCalendars phones={phones} onClose={close} />}
    </>
  )
}

// `stay`: a link to no day in particular is this page's own address, and following it would start the demo over.
function Outbox({ emails, onClose, stay }) {
  const here = window.location.origin + window.location.pathname
  return (
    <section className="outbox" aria-label="Emails the app would have sent">
      <div className="card-head">
        <h2>Emails the app would have sent</h2>
        <button className="btn" onClick={onClose}>Close</button>
      </div>
      <p className="muted small">Nothing was sent. In the real app each goes to the address shown. Links open this practice copy.</p>
      {emails.length === 0 && <p className="muted">No emails yet.</p>}
      <ol className="plain">
        {emails.map((e) => {
          const look = emailLook(e, here)
          return (
            <li key={e.id} className="email">
              <dl className="email-head">
                <dt>To</dt><dd>{e.to}</dd>
                <dt>Subject</dt><dd><b>{e.subject}</b></dd>
                <dt>Reply-To</dt><dd>{e.reply_to ?? <span className="muted">none</span>}</dd>
              </dl>
              <div className="email-body">
                {look.paragraphs.map((p, i) => <p key={i}>{p.split('\n').map((line, j) => <span key={j}>{j > 0 && <br />}{line}</span>)}</p>)}
                <p><a href={look.url} onClick={(click) => { if (stay && !e.link) click.preventDefault(); onClose() }}>{look.linkText}</a></p>
                <p>{look.footer}</p>
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

// Reads just enough of a calendar file to list its days. The checks read it with a real calendar reader.
const entriesIn = (file) => file.split('BEGIN:VEVENT').slice(1).map((e) => {
  const [, y, m, d] = e.match(/DTSTART;VALUE=DATE:(\d{4})(\d\d)(\d\d)/)
  return { day: `${y}-${m}-${d}`, says: e.match(/SUMMARY:(.*)/)[1].trim() }
})

function PhoneCalendars({ phones, onClose }) {
  return (
    <section className="outbox" aria-label="What each phone's calendar would get">
      <div className="card-head">
        <h2>What each phone's calendar would get</h2>
        <button className="btn" onClick={onClose}>Close</button>
      </div>
      <p className="muted small">From today on, as things stand right now. A real phone takes longer to look, up to a day or more. Each person only ever gets their own.</p>
      <div className="phones">
        {phones.map((p) => {
          const entries = p.ok ? entriesIn(p.file) : []
          return (
            <section key={p.initials} aria-label={`${p.initials}'s phone`}>
              <h3>{p.initials}</h3>
              {!p.made && <p className="muted small">No link yet. This is what they'd get with one.</p>}
              {!p.ok && <p className="error">{p.file}</p>}
              {p.ok && entries.length === 0 && <p className="muted small">Nothing coming up.</p>}
              <ul className="plain">{entries.map((e) => <li key={e.day + e.says}><span>{short(e.day)}, {e.day.slice(0, 4)}</span> <b>{e.says}</b></li>)}</ul>
            </section>
          )
        })}
      </div>
    </section>
  )
}
