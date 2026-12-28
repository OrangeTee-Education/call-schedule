// Stands in for Supabase while the checks and the practice copy run: an address on this computer, answered from the throwaway
// database. What it answers is in answer-requests.js, which the demo page uses too.
import { createServer } from 'node:http'
import { answerRequests, json } from './answer-requests.js'
import { openCalendar } from './calendar.js'

export async function startSupabase(db, now) { // now() is the time the checks pretend it is, in milliseconds
  const answer = answerRequests(db, now, await openCalendar(db))
  const server = createServer(async (req, res) => {
    let body = ''
    try { for await (const chunk of req) body += chunk } catch (e) {
      if (e.code === 'ECONNRESET') return // the page closed while it was still sending, as a check ended
      throw e
    }
    const { method, headers: { authorization } } = req
    const reply = method === 'OPTIONS' ? json(200, {})
      : await answer(new Request(new URL(req.url, 'http://supabase.test'), { method, headers: authorization ? { authorization } : {}, ...(body && { body }) }))
    res.writeHead(reply.status, Object.fromEntries(reply.headers))
    res.end(await reply.text())
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)) } }
}
