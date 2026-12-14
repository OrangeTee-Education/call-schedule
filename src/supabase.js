import { createClient } from '@supabase/supabase-js'

// Both values are public by design: they identify the project, and every rule is enforced in Postgres.
const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

export const supabase = createClient(url, key)

// Call a database function and throw its message on failure.
export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw new Error(error.message)
  return data
}
