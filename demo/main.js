// The demo page, call.orangeteelabs.com/demo (#96): the app on a practice copy that lives inside the page. Nothing in it is
// real. Everyone who opens it gets their own copy, and reloading starts it over.
// This file sets the date, shows that something is happening, and says so if the demo can't start. The rest is loaded
// after the date is set: database.js (the copy and what answers for Supabase), then Demo.jsx (the app).
import '../src/styles.css'

// It's always Mon Jan 11, 2027 here, for the app and for the database, which asks the browser what time it is. The clock
// starts at 9:00 AM and runs, so things done in the demo have times in order. It never gets to the next day.
const RealDate = Date
const opened = performance.now()
const start = new RealDate(2027, 0, 11, 9).getTime()
const end = new RealDate(2027, 0, 11, 23, 59).getTime()
const now = () => Math.min(Math.floor(start + performance.now() - opened), end)
window.Date = new Proxy(RealDate, {
  construct: (target, args, made) => Reflect.construct(target, args.length ? args : [now()], made),
  apply: () => new RealDate(now()).toString(),
  get: (target, name) => (name === 'now' ? now : target[name]),
})

// Without the last slash the page still opens, and this puts it in the address.
const { pathname, search, hash } = window.location
if (`${pathname}/` === import.meta.env.BASE_URL) window.history.replaceState(null, '', `${pathname}/${search}${hash}`)

// A database file that doesn't arrive leaves PGlite waiting forever, and only the browser hears about it. So listen there too.
const failed = new Promise((_, fail) => window.addEventListener('unhandledrejection', (e) => { e.preventDefault(); console.error(e.reason); fail(e.reason) }))

try {
  const { openCopy } = await import('./database.js')
  await Promise.race([openCopy(), failed])
  const { showDemo } = await import('./Demo.jsx') // the app looks for Supabase as it loads, so the copy has to answer first
  await showDemo(document.getElementById('root'))
} catch (e) {
  console.error(e)
  const sorry = Object.assign(document.createElement('p'), { className: 'page-msg', textContent: "The demo couldn't start. Reload the page to try again. If it still doesn't open, try another browser or another computer." })
  sorry.setAttribute('role', 'alert')
  document.getElementById('root').replaceChildren(sorry)
}
