import { useEffect, useState } from 'react'
import { supabase } from '../supabase.js'
import { emailLook } from '../emailLook.js'

// Only in the practice copy (npm run practice): says nothing here is real, and switches between the six people.
// Emails lists every email the app would have sent (#6), newest first, the way each would arrive. Nothing is sent. While
// it's open it looks for new ones every couple of seconds (#75), so an offer declined under it shows up by itself.
const readOutbox = () => fetch(`${import.meta.env.VITE_SUPABASE_URL}/practice/outbox`, { method: 'POST' }).then((r) => r.json())

export default function PracticeBar() {
  const [who, setWho] = useState('')
  const [outbox, setOutbox] = useState(null) // null while closed
  useEffect(() => { supabase.auth.getSession().then(({ data }) => setWho(data.session?.user.email?.split('@')[0].toUpperCase() ?? '')) }, [])
  async function signIn(initials) {
    await supabase.auth.signInWithPassword({ email: `${initials.toLowerCase()}@test`, password: 'practice' })
    window.location.reload()
  }
  async function openOutbox() {
    setOutbox(await readOutbox())
  }
  const isOpen = outbox !== null
  useEffect(() => {
    if (!isOpen) return
    const look = () => readOutbox().then((now) => setOutbox((was) => (was && now[0]?.id !== was[0]?.id ? now : was)), () => {})
    const timer = setInterval(look, 2000)
    return () => clearInterval(timer)
  }, [isOpen])
  // The two monthly emails (#7), without waiting for the date: sends the next open month's, then shows them.
  async function remind(which) {
    await fetch(`${import.meta.env.VITE_SUPABASE_URL}/practice/reminder`, { method: 'POST', body: JSON.stringify({ which }) })
    openOutbox()
  }
  return (
    <>
      <div className="practice" role="region" aria-label="Practice copy">
        <b>Practice copy: nothing here is real.</b> Sign in as
        {['MW', 'PC', 'PD', 'JG', 'SC', 'TC'].map((p) => (
          <button key={p} aria-pressed={who === p} onClick={() => signIn(p)}>{p}</button>
        ))}
        <button className="remind-btn" onClick={() => remind('10th')}>Send the 10th's reminder</button>
        <button onClick={() => remind('15th')}>Send the 15th's round-up</button>
        <button className="outbox-btn" aria-expanded={outbox !== null} onClick={() => (outbox ? setOutbox(null) : openOutbox())}>
          Emails
        </button>
      </div>
      {outbox && <Outbox emails={outbox} onClose={() => setOutbox(null)} />}
    </>
  )
}

function Outbox({ emails, onClose }) {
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
                <p><a href={look.url} onClick={onClose}>{look.linkText}</a></p>
                <p>{look.footer}</p>
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}
