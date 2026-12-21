// How an app email looks once the send-email function has added its link and footer (#6). The practice outbox uses
// this to show each email as it would arrive. Mirrors supabase/functions/send-email/index.ts: change both together.
//   body: what the database queued: { to, subject, text, link?, reply_to?, contact? }
//   appUrl: where the link goes (the live app in a real email; this copy of the app in the practice outbox)
export function emailLook(body, appUrl = 'https://call.orangeteelabs.com/') {
  const { text, link, reply_to: replyTo, contact } = body
  const url = appUrl + (link ?? '')
  const linkText = link ? 'Open it on the calendar' : 'Open the Call Schedule'
  const footer = replyTo ? `Reply to this email to reach ${contact ?? 'them'}.`
    : contact ? `This address only sends email. To talk it over, contact ${contact}.`
    : "This address only sends email, so please don't reply."
  return { paragraphs: text.trim().split(/\n\s*\n/), url, linkText, footer }
}
