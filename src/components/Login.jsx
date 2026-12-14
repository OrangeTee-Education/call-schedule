import { useState } from 'react'
import { supabase } from '../supabase.js'

const appUrl = () => window.location.origin + import.meta.env.BASE_URL

export default function Login() {
  const [mode, setMode] = useState('signin') // signin | signup | forgot
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [initials, setInitials] = useState('')
  const [fullName, setFullName] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const go = (m) => { setMode(m); setMsg(null) }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    try {
      if (mode === 'signin') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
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
        if (!data.session) setMsg({ ok: true, text: 'Check your email and click the link to confirm your address. Then sign in here.' })
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: appUrl() })
        if (error) throw new Error(error.message)
        setMsg({ ok: true, text: 'If that email has an account, a reset link is on its way.' })
      }
    } catch (err) {
      setMsg({ ok: false, text: err.message })
    }
    setBusy(false)
  }

  const title = { signin: 'Sign in', signup: 'Create an account', forgot: 'Reset your password' }[mode]

  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <div className="eyebrow">Call Schedule</div>
        <h1>{title}</h1>
        {mode === 'signup' && (
          <>
            <p className="muted small">PC or PD approves new accounts. Once approved, you'll see the schedule.</p>
            <label>Your name
              <input autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
            </label>
            <label>Initials you go by on the schedule
              <input required maxLength={3} value={initials} onChange={(e) => setInitials(e.target.value.toUpperCase())} placeholder="e.g. JG" />
            </label>
          </>
        )}
        <label>{mode === 'signup' ? 'Email for messages' : 'Email'}
          <input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        {mode !== 'forgot' && (
          <label>Password
            <input type="password" required minLength={mode === 'signup' ? 8 : undefined}
              autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
              value={password} onChange={(e) => setPassword(e.target.value)} />
            {mode === 'signup' && <span className="muted small">At least 8 characters.</span>}
          </label>
        )}
        {msg && <p className={msg.ok ? 'ok' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</p>}
        <button className="btn primary" disabled={busy}>
          {busy ? 'One moment…' : { signin: 'Sign in', signup: 'Create account', forgot: 'Send reset link' }[mode]}
        </button>
        <div className="login-links">
          {mode !== 'signin' && <button type="button" className="link-btn" onClick={() => go('signin')}>Back to sign in</button>}
          {mode === 'signin' && <button type="button" className="link-btn" onClick={() => go('signup')}>Create an account</button>}
          {mode === 'signin' && <button type="button" className="link-btn" onClick={() => go('forgot')}>Forgot password?</button>}
        </div>
      </form>
    </div>
  )
}
