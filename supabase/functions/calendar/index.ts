// Someone's own days as a calendar that phones and calendar apps can subscribe to (#10):
//   https://<project>.supabase.co/functions/v1/calendar/<secret>.ics
//
// Open to anyone who has the link, since calendar apps can't sign in. The secret in it is the only key. The database
// says which days are behind it (public.calendar_days), and gives only dates and kinds: no names, notes or addresses.
// Deploy with verify_jwt = false, because that setting checks for a signed-in person and a calendar app isn't one.
//
// A link that's wrong, was reset, or whose person has left gets a calendar with only the notice. If something fails on
// our side, it gets an error and never an empty calendar: a calendar app keeps the days it has when it gets an error,
// and wipes them when it gets an empty calendar.
//
// Secrets: SUPABASE_URL and SUPABASE_SECRET_KEYS are provided by Supabase. There is none to add.

const WORDS: Record<string, string> = {
  call: 'On call',
  vacation: 'Vacation',
  asked_call: 'Asked: call',
  asked_vacation: 'Asked: vacation',
  off: 'This calendar link was turned off. Get a new one in Settings.',
}

type Entry = { day: string; kind: string }

async function daysBehind(secret: string): Promise<Entry[]> {
  const key = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/calendar_days`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_secret: secret }),
  })
  if (!res.ok) throw new Error(`calendar_days failed: ${res.status}`)
  return await res.json()
}

const compact = (day: string) => day.replaceAll('-', '') // 2027-04-24 → 20270424
const dayAfter = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

// All day, and marked free, so it doesn't block meetings. An all-day event ends on the day after.
function event({ day, kind }: Entry, now: string): string[] {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !Object.hasOwn(WORDS, kind)) throw new Error('calendar_days gave something unexpected')
  return [
    'BEGIN:VEVENT',
    `UID:${day}-${kind}@call.orangeteelabs.com`,
    `DTSTAMP:${now}`,
    `DTSTART;VALUE=DATE:${compact(day)}`,
    `DTEND;VALUE=DATE:${compact(dayAfter(day))}`,
    `SUMMARY:${WORDS[kind]}`,
    'TRANSP:TRANSPARENT',
    'X-MICROSOFT-CDO-BUSYSTATUS:FREE',
    'END:VEVENT',
  ]
}

// The two hours are how often we'd like an app to look. Each app decides for itself.
// No line here is over 75 characters, which is where the format would want it folded.
function calendar(entries: Entry[]): string {
  const now = new Date().toISOString().replace(/[-:]|\.\d+/g, '')
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Call Schedule//Calendar feed//EN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Call Schedule',
    'REFRESH-INTERVAL;VALUE=DURATION:PT2H',
    'X-PUBLISHED-TTL:PT2H',
    ...entries.flatMap((e) => event(e, now)),
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('GET only', { status: 405, headers: { Allow: 'GET, HEAD' } })
  try {
    const secret = new URL(req.url).pathname.split('/').pop()!.replace(/\.ics$/, '')
    const file = calendar(await daysBehind(secret))
    return new Response(req.method === 'HEAD' ? null : file, {
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-store' },
    })
  } catch (e) {
    console.error('calendar failed', e) // never the link itself
    return new Response('The calendar could not be read just now. Try again later.', { status: 500 })
  }
})
