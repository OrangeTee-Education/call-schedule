import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import App from '../src/App.jsx'
import PracticeBar from '../src/components/PracticeBar.jsx'
import { supabase } from '../src/supabase.js'

// The app under the purple bar. Switching people can't reload the page, because that would start the demo over. A new key
// makes React draw the app again from the start instead, which looks the same.
function Demo() {
  const [turn, setTurn] = useState(0)
  return (
    <>
      <PracticeBar onSwitch={() => setTurn((n) => n + 1)} />
      <App key={turn} />
    </>
  )
}

// Always a new sign-in, as JG: the copy is new each time, so one from an earlier visit wouldn't fit it.
export async function showDemo(root) {
  const { error } = await supabase.auth.signInWithPassword({ email: 'jg@test', password: 'demo' })
  if (error) throw error
  createRoot(root).render(<React.StrictMode><Demo /></React.StrictMode>)
}
