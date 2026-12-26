import { useState } from 'react'
import { supabase } from '../supabase.js'

// Shown to a signed-in account that isn't linked to a call taker yet.
export function AccountStatus({ request, email, onRefresh }) {
  let body
  if (request?.status === 'pending') {
    body = <p>Your account is waiting for a scheduler to approve it{request.initials ? <> as <b>{request.initials}</b></> : null}. Once it's approved, the schedule opens here by itself.</p>
  } else if (request?.status === 'denied') {
    body = <p>Your account request wasn't approved.{request.decision_note ? <> Note: “{request.decision_note}”</> : null} Talk to a scheduler if that's a mistake.</p>
  } else {
    body = <p>This account isn't linked to anyone on the schedule. Ask a scheduler to check it.</p>
  }
  return (
    <div className="login-wrap">
      <div className="card login">
        <div className="eyebrow">Call Schedule</div>
        <h1>Almost there</h1>
        {body}
        <p className="muted small">Signed in as {email}.</p>
        <div className="btn-row">
          <button className="btn primary" onClick={onRefresh}>Check again</button>
          <button className="btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </div>
    </div>
  )
}

// Shown after following a password-reset link.
export function SetPassword({ onDone }) {
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password })
    setBusy(false)
    if (error) setMsg(error.message)
    else onDone()
  }
  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <div className="eyebrow">Call Schedule</div>
        <h1>Choose a new password</h1>
        <label>New password
          <input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {msg && <p className="error" role="alert">{msg}</p>}
        <button className="btn primary" disabled={busy}>Save password</button>
      </form>
    </div>
  )
}
