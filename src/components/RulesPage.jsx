import { AREAS, RULES, exampleWeeks } from '../rules.js'
import { long, short } from '../dates.js'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// To an example, or back to its rule. Moves the keyboard and screen readers there too. Not a # link: the app reads
// those as a request to open (#44).
function goTo(id) {
  const el = document.getElementById(id)
  el?.scrollIntoView({ block: 'start' })
  el?.focus({ preventScroll: true })
}

function ExampleCalendar({ example, holidays, label }) {
  return (
    <table className="ex-cal">
      <caption className="sr">{label}</caption>
      <thead><tr>{WEEKDAYS.map((w) => <th key={w} scope="col">{w}</th>)}</tr></thead>
      <tbody>
        {exampleWeeks(example).map((week) => (
          <tr key={week[0]}>
            {week.map((d) => (
              <td key={d} data-day={d}>
                <span className="ex-date" aria-hidden="true">{d === example.from || d.endsWith('-01') ? short(d).slice(4) : Number(d.slice(8))}</span>
                <span className="sr">{long(d)}</span>
                {holidays[d] && <span className="ex-hol">holiday</span>}
                {(example.marks[d] ?? []).map(([look, who, what]) => (
                  <span key={who + what} className={`ex-tag ${look}`}>{who && <b>{who}</b>} {what}</span>
                ))}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// The rules everyone goes by (#9), then an example of each. What it says is in src/rules.js.
export default function RulesPage({ data }) {
  const holding = (role) => data.people.filter((p) => data.rolesOf(p.id).has(role)).map((p) => p.initials).join(' and ')
  const [callScheduler, vacationScheduler] = ['call_scheduler', 'vacation_scheduler'].map(holding)
  return (
    <div className="stack rules">
      <h1 className="month-title">Rules</h1>
      {AREAS.map((area) => (
        <section key={area.name} className="card" aria-label={area.name}>
          <h2>{area.name}</h2>
          <ol className="rule-list" start={RULES.find((r) => r.id === area.rules[0].id).n}>
            {RULES.filter((r) => area.rules.some((a) => a.id === r.id)).map((r) => (
              <li key={r.id} id={`rule-${r.id}`} tabIndex={-1}>
                <b>{r.title}</b> {r.text}
                {r.schedulers && callScheduler && vacationScheduler && (
                  <span className="rule-now"> Right now, the call scheduler is {callScheduler} and the vacation scheduler is {vacationScheduler}.</span>
                )}{' '}
                <button className="link-btn" onClick={() => goTo(`example-${r.id}`)}>See example<span className="sr"> of rule {r.n}</span></button>
              </li>
            ))}
          </ol>
        </section>
      ))}
      <p className="muted small rules-note">Think a rule should be different? Talk to the call scheduler or the vacation scheduler.</p>

      <h2 className="examples-title">Examples</h2>
      <p className="muted small rules-note">AA, BB and CC are made up. These aren't real assignments.</p>
      <div className="examples">
        {RULES.map((r) => {
          const example = r.example(data)
          return (
            <section key={r.id} className="card example" aria-labelledby={`example-${r.id}`}>
              <h3 id={`example-${r.id}`} tabIndex={-1}>{r.n}. {r.title}</h3>
              <ExampleCalendar example={example} holidays={data.holidays} label={`Example of rule ${r.n}`} />
              <p>{example.says}</p>
              <button className="link-btn" onClick={() => goTo(`rule-${r.id}`)}>Back to rule {r.n}</button>
            </section>
          )
        })}
      </div>
    </div>
  )
}
