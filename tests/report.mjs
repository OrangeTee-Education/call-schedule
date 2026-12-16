// Prints each check. A check for a bug we already know about carries its issue number, so it doesn't count as a failure
// until the bug is fixed. When the fix is in, the check says so: delete its issue number to make it an ordinary check.
const n = { pass: 0, fail: 0, known: 0, fixed: 0 }

export function check(name, good, detail = '', issue) {
  const kind = issue ? (good ? 'fixed' : 'known') : (good ? 'pass' : 'fail')
  n[kind]++
  const label = { pass: 'PASS ', fail: 'FAIL ', known: `KNOWN #${issue} `, fixed: `FIXED #${issue} ` }[kind]
  console.log(label + name + (good || !detail ? '' : `\n       ${detail}`))
}

export function equal(name, got, want, issue) {
  const g = JSON.stringify(got) ?? 'nothing'
  const good = want instanceof RegExp ? want.test(g) : g === JSON.stringify(want)
  check(name, good, `got ${g}, expected ${want instanceof RegExp ? want : JSON.stringify(want)}`, issue)
}

export const section = (title) => console.log(`\n## ${title}`)

export function finish() {
  console.log(`\n${n.pass} passed, ${n.fail} failed, ${n.known} known bugs still open, ${n.fixed} known bugs now fixed`)
  if (n.fixed) console.log('Delete the issue number from each check marked FIXED, so it fails if the bug ever comes back.')
  process.exitCode = n.fail ? 1 : 0
}
