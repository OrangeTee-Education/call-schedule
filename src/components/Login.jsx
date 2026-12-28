import { useState } from 'react'
import { supabase } from '../supabase.js'
import { FIRST_TIME } from '../howTo.js'
import HowToSteps from './HowToSteps.jsx'

const LOOK_FOR = 'Look for an email from Anesthesia Schedule (check spam too)'

const appUrl = () => window.location.origin + import.meta.env.BASE_URL

export default function Login({ initialMode = 'signin' }) {
  const [mode, setMode] = useState(initialMode) // signin | signup | forgot | resend
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [initials, setInitials] = useState('')
  const [fullName, setFullName] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  const [unconfirmed, setUnconfirmed] = useState(false)
  const [firstTime, setFirstTime] = useState({}) // where they are in "First time here?" (#88)

  const go = (m) => { setMode(m); setMsg(null); setUnconfirmed(false) }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    setUnconfirmed(false)
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error?.code === 'email_not_confirmed') {
          setUnconfirmed(true)
          throw new Error('Your email isn\'t confirmed yet. Use the link we emailed you, or send a new one.')
        }
        if (error) throw new Error(error.message === 'Invalid login credentials' ? 'That email and password don\'t match.' : error.message)
      } else if (mode === 'signup') {
        if (!/^[A-Za-z]{2,3}$/.test(initials.trim())) throw new Error('Initials should be 2 or 3 letters.')
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { initials: initials.trim().toUpperCase(), full_name: fullName.trim() },
            emailRedirectTo: appUrl(),
          },
        })
        if (error) throw new Error(error.message)
        if (!data.session) setMsg({ ok: true, text: `Almost done. ${LOOK_FOR} and use the link in it to confirm your address.` })
      } else if (mode === 'resend') {
        const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: appUrl() } })
        if (error) throw new Error(error.message)
        setMsg({ ok: true, text: `If that email is waiting to be confirmed, a new link is on its way. ${LOOK_FOR}.` })
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl() })
        if (error) throw new Error(error.message)
        setMsg({ ok: true, text: `If that email has an account, a reset link is on its way. ${LOOK_FOR}.` })
      }
    } catch (err) {
      setMsg({ ok: false, text: err.message })
    }
    setBusy(false)
  }

  const title = { signin: 'Sign in', signup: 'Create an account', forgot: 'Reset your password', resend: 'Confirm your email' }[mode]
  // Once an email is on its way, hide the form: pressing send again would cancel the link just sent.
  const sent = msg?.ok

  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <div className="eyebrow">Call Schedule</div>
        <h1>{title}</h1>
        {mode === 'signup' && !sent && (
          <>
            <p className="muted small">A scheduler approves new accounts. Once approved, you'll see the schedule.</p>
            <label>Your name
              <input autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </label>
            <label>Initials you go by on the schedule
              <input required maxLength={3} value={initials} onChange={(e) => setInitials(e.target.value.toUpperCase())} placeholder="e.g. JG" />
            </label>
          </>
        )}
        {mode === 'resend' && !sent && <p className="muted small">We'll send a new confirmation link to the address you signed up with.</p>}
        {!sent && <label>{mode === 'signup' ? 'Email for messages' : 'Email'}
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>}
        {['signin', 'signup'].includes(mode) && !sent && (
          <label>Password
            <input type="password" required minLength={mode === 'signup' ? 8 : undefined}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password} onChange={(e) => setPassword(e.target.value)} />
            {mode === 'signup' && <span className="muted small">At least 8 characters.</span>}
          </label>
        )}
        {msg && <p className={msg.ok ? 'ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        {!sent && <button className="btn primary" disabled={busy}>
          {busy ? 'One moment…' : { signin: 'Sign in', signup: 'Create account', forgot: 'Send reset link', resend: 'Send a new link' }[mode]}
        </button>}
        <div className="login-links">
          {mode !== 'signin' && <button type="button" className="link-btn" onClick={() => go('signin')}>Back to sign in</button>}
          {unconfirmed && <button type="button" className="link-btn" onClick={() => go('resend')}>Send a new confirmation link</button>}
          {mode === 'signin' && <button type="button" className="link-btn" onClick={() => go('signup')}>Create an account</button>}
          {mode === 'signin' && <button type="button" className="link-btn" onClick={() => go('forgot')}>Forgot password?</button>}
        </div>
        {/* A practice copy inside the page (#96), built apart from the app: a link, and not in the practice copies themselves. */}
        {mode === 'signin' && !import.meta.env.VITE_PRACTICE && (
          <div className="try-demo">
            <a className="link-btn" href={`${import.meta.env.BASE_URL}demo/`}>Try the demo</a>
            <p className="muted small">Nothing in it is real. No account needed.</p>
          </div>
        )}
        {/* The first task of the How to page (#88), and nothing else from the app. It stays open while they create the account. */}
        {['signin', 'signup'].includes(mode) && (
          <details className="task" 
            onToggle={(e) => { const el = e.currentTarget; if (e.target === el) setFirstTime((was) => ({ ...was, open: el.open })) }}>
            <summary>First time here?</summary>
            {firstTime.open && <HowToSteps task={FIRST_TIME} place={firstTime} setPlace={setFirstTime} />}
          </details>
        )}
      </form>
    </div>
  )
}
