// Sends one email through Resend. Only the database calls this (public.send_email in supabase/migrations/).
// Optional extras (#6): link ('#request=<id>' or '#swap=<id>', so the email's link opens that request or swap offer (#75) on
// the calendar, or '#month=2027-02', so it opens that month, #7), reply_to (one
// address: Reply then reaches the person who caused the email) and contact (their initials, for the footer).
//
// Closed to the public: every call must carry the secret that the database made for itself and keeps in its Vault.
// The function asks the database whether the secret matches, so nobody ever has to copy it anywhere.
// Deploy with verify_jwt = false, because that setting checks for a signed-in person and this caller isn't one.
//
// Secrets: RESEND_API_KEY (added by hand). SUPABASE_URL and SUPABASE_SECRET_KEYS are provided by Supabase.

const FROM = 'Anesthesia Schedule <anesthesia-schedule@mail.orangeteelabs.com>'
const APP_URL = 'https://call.orangeteelabs.com/'
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status })
const isAddress = (s: unknown) => typeof s === 'string' && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(s)
const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

async function callerIsDatabase(secret: string | null): Promise<boolean> {
  if (!secret) return false
  const key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/check_send_email_secret`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_secret: secret }),
  })
  if (!res.ok) throw new Error(`secret check failed: ${res.status}`)
  return (await res.json()) === true
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return reply(405, { error: 'POST only' })
  try {
    if (!(await callerIsDatabase(req.headers.get('x-send-email-secret')))) return reply(401, { error: 'Not allowed' })

    const { to, subject, text, link, reply_to, contact } = await req.json().catch(() => ({}))
    if (!isAddress(to)) return reply(400, { error: 'to must be one email address' })
    if (typeof subject !== 'string' || !subject.trim() || /[\r\n]/.test(subject)) return reply(400, { error: 'subject must be one line of text' })
    if (typeof text !== 'string' || !text.trim()) return reply(400, { error: 'text is missing' })
    // The extras are optional (#6), so callers that send only to, subject and text keep working.
    if (link != null && (typeof link !== 'string' || !/^#((request|swap)=[0-9a-f-]{36}|month=\d{4}-(0[1-9]|1[0-2]))$/.test(link))) return reply(400, { error: 'link must be #request=<id>, #swap=<id> or #month=<YYYY-MM>' })
    if (reply_to != null && !isAddress(reply_to)) return reply(400, { error: 'reply_to must be one email address' })
    if (contact != null && (typeof contact !== 'string' || !/^[A-Z]{2,3}$/.test(contact))) return reply(400, { error: 'contact must be initials' })

    const apiKey = Deno.env.get('RESEND_API_KEY')
    if (!apiKey) return reply(500, { error: 'RESEND_API_KEY is not set' })

    // Plain text in, plain text and simple HTML out. A blank line starts a new paragraph. No colors, logos or tables,
    // so it gets past workplace filters and reads well on a phone. src/emailLook.js shows the same in the practice outbox.
    const paragraphs = text.trim().split(/\n\s*\n/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('\n')
    const url = APP_URL + (link ?? '')
    const month = link?.match(/^#month=\d{4}-(\d\d)$/)?.[1]
    const linkText = month ? `Open ${MONTHS[Number(month) - 1]} on the calendar` : link ? 'Open it on the calendar' : 'Open the Call Schedule'
    const footer = reply_to ? `Reply to this email to reach ${contact ?? 'them'}.`
      : contact ? `This address only sends email. To talk it over, contact ${contact}.`
      : "This address only sends email, so please don't reply."
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: FROM,
        to: [to],
        subject: subject.trim(),
        ...(reply_to && { reply_to }),
        text: `${text.trim()}\n\n${linkText}: ${url}\n\n${footer}`,
        html: `${paragraphs}\n<p><a href="${url}">${linkText}</a></p>\n<p>${escapeHtml(footer)}</p>`,
      }),
    })
    const result = await res.json().catch(() => ({}))
    if (!res.ok) {
      console.error('Resend refused the email', res.status, result?.name, result?.message)
      return reply(502, { error: 'Resend refused the email', detail: result?.message })
    }
    return reply(200, { id: result.id })
  } catch (e) {
    console.error('send-email failed', e)
    return reply(500, { error: 'send-email failed' })
  }
})
