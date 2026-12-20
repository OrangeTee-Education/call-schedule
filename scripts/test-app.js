// Runs the app checks (tests/app.test.js) in one browser, or in all four one after another (#53).
//   node scripts/test-app.js chrome | firefox | webkit | iphone | all
// A script rather than `BROWSER=firefox node --test ...`, because PowerShell on Windows doesn't understand that.
// Anything after the browser goes to node --test, e.g.  npm run test:firefox -- --test-name-pattern="keyboard"
import { spawnSync } from 'node:child_process'

const BROWSERS = ['chrome', 'firefox', 'webkit', 'iphone']
const [asked = 'chrome', ...extra] = process.argv.slice(2)
const runs = asked === 'all' ? BROWSERS : [asked]
if (!runs.every((b) => BROWSERS.includes(b))) {
  console.error(`Which browser? ${asked} isn't one of: ${BROWSERS.join(', ')}, all`)
  process.exit(2)
}

const results = []
for (const name of runs) {
  if (runs.length > 1) console.log(`\n===== The app in ${name} =====\n`)
  const started = Date.now()
  // The iphone run is only the checks with (phone) in their name: the others are written for a computer's screen.
  const only = name === 'iphone' ? ['--test-name-pattern=\\(phone\\)'] : []
  const { status } = spawnSync(process.execPath, ['--test', '--test-reporter=spec', ...only, ...extra, 'tests/app.test.js'],
    { stdio: 'inherit', env: { ...process.env, BROWSER: name } })
  results.push({ name, passed: status === 0, minutes: ((Date.now() - started) / 60_000).toFixed(1) })
}

if (runs.length > 1) {
  console.log('\n===== Summary =====')
  for (const r of results) console.log(`${r.passed ? 'passed' : 'FAILED'}  ${r.name.padEnd(8)} ${r.minutes} min`)
  const failed = results.filter((r) => !r.passed).map((r) => r.name)
  console.log(failed.length ? `\nFailed in: ${failed.join(', ')}. Pictures of every open page are in tests/screenshots/<browser>/.` : '\nAll four passed.')
}
process.exit(results.every((r) => r.passed) ? 0 : 1)
