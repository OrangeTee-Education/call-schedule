// The real send-email function (supabase/functions/send-email/index.ts), run with a stand-in for Resend: what it would
// have sent for one queued email. Nothing leaves the computer. The function is written for Supabase's own runtime (Deno),
// so this gives it the few things it expects from there.
import { readFileSync } from 'node:fs'
import { transformWithEsbuild } from 'vite'

const FILE = new URL('../../supabase/functions/send-email/index.ts', import.meta.url)
const ENV = { RESEND_API_KEY: 'test', SUPABASE_URL: 'http://supabase.test', SUPABASE_SECRET_KEYS: '{"default":"test"}' }

export async function openSendEmail() {
  let handler, sent
  const real = { Deno: globalThis.Deno, fetch: globalThis.fetch }
  globalThis.Deno = { env: { get: (name) => ENV[name] }, serve: (fn) => { handler = fn } }
  globalThis.fetch = async (url, { body }) => {
    if (url === `${ENV.SUPABASE_URL}/rest/v1/rpc/check_send_email_secret`) return Response.json(true)
    if (url !== 'https://api.resend.com/emails') throw new Error(`send-email tried to reach ${url}`)
    sent = JSON.parse(body)
    return Response.json({ id: 'test' })
  }
  const close = () => Object.assign(globalThis, real)
  try {
    const { code } = await transformWithEsbuild(readFileSync(FILE, 'utf8'), 'index.ts', { sourcemap: false })
    await import(`data:text/javascript,${encodeURIComponent(code)}`)
  } catch (e) { close(); throw e }
  return {
    // `body` is what the database queues: { to, subject, text, link?, reply_to?, contact? }. Returns what Resend is given.
    async send(body) {
      sent = null
      const res = await handler(new Request('http://send-email.test', { method: 'POST', headers: { 'x-send-email-secret': 'test' }, body: JSON.stringify(body) }))
      if (res.status !== 200) throw new Error(`send-email said ${res.status}: ${(await res.json()).error}`)
      return sent
    },
    close,
  }
}
