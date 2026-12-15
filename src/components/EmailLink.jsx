import { useState } from 'react'
import { supabase } from '../supabase.js'

// The links in our emails open this page: ?token_hash=…&type=email (confirm a sign-up) or type=recovery (reset a password).
// The link only works once, and some workplace email scanners open every link before the reader does.
// So opening the page does nothing by itself; the link is used up when a person presses the button.
export function readEmailLink() {
  const q = new URLSearchParams(window.location.search)
  const tokenHash = q.get('token_hash')
  const type = q.get('type')
  return tokenHash && ['email', 'recovery'].includes(type) ? { tokenHash, type } : null
}

const TEXT = {
  email: {
    title: 'Confirm your email',
    body: 'Press the button to finish creating your account.',
    button: 'Confirm my email',
    expired: 'This link has expired or was already used. If you\'ve confirmed your email before, just sign in. Otherwise, send yourself a new link.',
    again: 'resend',
  },
  recovery: {
    title: 'Reset your password',
    body: 'Press the button to choose a new password.',
    button: 'Choose a new password',
    expired: 'This link has expired or was already used. Each link works once, and only the newest one works.',
    again: 'forgot',
  },
}

// onDone: the link worked and the person is signed in. onLeave(mode): go to the sign-in page in that mode.
export default function EmailLink({ link, onDone, onLeave }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [expired, setExpired] = useState(false)
  const t = TEXT[link.type]

  async function use() {
    setBusy(true)
    setError('')
    const { error } = await supabase.auth.verifyOtp({ token_hash: link.tokenHash, type: link.type })
    setBusy(false)
    if (!error) onDone()
    else if (error.code === 'otp_expired' || error.status === 403) setExpired(true)
    else setError(`That didn't go through. Check your connection and try again. (${error.message})`)
  }

  return (
    <div className="login-wrap">
      <div className="card login">
        <div className="eyebrow">Call Schedule</div>
        <h1>{t.title}</h1>
        {expired ? (
          <>
            <p className="error" role="alert">{t.expired}</p>
            <button className="btn primary" onClick={() => onLeave(t.again)}>Send a new link</button>
            <div className="login-links">
              <button type="button" className="link-btn" onClick={() => onLeave('signin')}>Go to sign in</button>
            </div>
          </>
        ) : (
          <>
            <p>{t.body}</p>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="btn primary" disabled={busy} onClick={use}>{busy ? 'One moment…' : t.button}</button>
          </>
        )}
      </div>
    </div>
  )
}
