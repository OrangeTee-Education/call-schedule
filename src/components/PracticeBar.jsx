import { useEffect, useState } from 'react'
import { supabase } from '../supabase.js'

// Only in the practice copy (npm run practice): says nothing here is real, and switches between the six people.
export default function PracticeBar() {
  const [who, setWho] = useState('')
  useEffect(() => { supabase.auth.getSession().then(({ data }) => setWho(data.session?.user.email?.split('@')[0].toUpperCase() ?? '')) }, [])
  async function signIn(initials) {
    await supabase.auth.signInWithPassword({ email: `${initials.toLowerCase()}@test`, password: 'practice' })
    window.location.reload()
  }
  return (
    <div className="practice" role="region" aria-label="Practice copy">
      <b>Practice copy: nothing here is real.</b> Sign in as
      {['MW', 'PC', 'PD', 'JG', 'SC', 'TC'].map((p) => (
        <button key={p} aria-pressed={who === p} onClick={() => signIn(p)}>{p}</button>
      ))}
    </div>
  )
}
