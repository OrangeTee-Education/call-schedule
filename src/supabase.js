import { createClient } from '@supabase/supabase-js'

// Both values are public by design: they identify the project, and every rule is enforced in Postgres.
// The fallbacks mean a Netlify build works without any environment variables set.
const url = import.meta.env.VITE_SUPABASE_URL || 'https://lfobqwivmhoqedqspiie.supabase.co'
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_KUikQL1nfuJj_SbWBTPK-A_oPyghK7O'

export const supabase = createClient(url, key)

// Call a database function and throw its message on failure.
export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}
