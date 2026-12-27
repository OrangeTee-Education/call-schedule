// The website the checks open: the same built files that go on Netlify, built once per run (#88).
// Before, each check translated all the app's code again and sent it as 64 files. On a slow GitHub machine, late in a
// 30-minute run, that took Firefox more than 10 seconds, and the check failed. The built site is 8 files.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const PRETEND = 'http://supabase.invalid' // no such place; each check's own database goes here as its page is sent
// Where netlify.toml sends an address that isn't a file: the first rule that fits, as on Netlify.
const RULES = [...readFileSync(join(ROOT, 'netlify.toml'), 'utf8').matchAll(/^\[\[redirects\]\]\s+from = "(.+)"\s+to = "(.+)"/gm)].map(([, from, to]) => ({ from, to }))
const ruleFor = (path) => RULES.find(({ from }) => (from.endsWith('/*') ? path.startsWith(from.slice(0, -1)) : path === from)).to
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' }

// In a program of its own, so its settings don't reach the practice site, which runs from the code.
export function buildSite() {
  const dir = mkdtempSync(join(tmpdir(), 'call-schedule-site-'))
  // The app, then the demo page (#96), as in npm run build. The demo has to keep to its own address whatever these settings say.
  for (const more of [['--outDir', dir], ['--config', 'vite.demo.config.js', '--outDir', join(dir, 'demo')]]) execFileSync(process.execPath, ['node_modules/vite/bin/vite.js', 'build', ...more, '--emptyOutDir', '--logLevel', 'error'],
    { cwd: ROOT, stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production', VITE_BASE: '/', VITE_PRACTICE: '', VITE_SUPABASE_URL: PRETEND, VITE_SUPABASE_PUBLISHABLE_KEY: 'test' } })
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) }
}

export async function startSite(dir, supabaseUrl) {
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://site').pathname))
    const send = (file) => {
      const type = TYPES[extname(file)] ?? 'application/octet-stream'
      const body = readFileSync(join(dir, file))
      res.writeHead(200, { 'content-type': type }).end(type === 'text/javascript' ? body.toString().replaceAll(PRETEND, supabaseUrl) : body)
    }
    try { send(path.endsWith('/') ? `${path}index.html` : path) } catch { extname(path) ? res.writeHead(404).end() : send(ruleFor(path)) }
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); return new Promise((r) => server.close(r)) } }
}
