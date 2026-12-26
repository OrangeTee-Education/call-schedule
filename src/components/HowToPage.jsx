import { useEffect } from 'react'
import { PHONE_NOTE, SECTIONS, TASKS } from '../howTo.js'
import { RULES } from '../rules.js'
import { goTo } from './RulesPage.jsx'
import HowToSteps from './HowToSteps.jsx'

// How to do each task in the app (#88), for everyone. What it says is in src/howTo.js. Each task is one line that opens to its
// steps. `open` is the ids of the open ones, which App.jsx keeps, so they're still open after a look at another page.
// `onWhy(task, rule)` goes to that rule on the Rules page, and `back` is the task someone comes back to from there.
export default function HowToPage({ open, setOpen, back, onWhy }) {
  useEffect(() => { if (back) goTo(`how-${back}`) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- only on arriving
  const toggle = (id, on) => setOpen((ids) => (ids.includes(id) === on ? ids : on ? [...ids, id] : ids.filter((x) => x !== id)))
  return (
    <div className="stack how-page">
      <h1 className="month-title">How to</h1>
      <p className="muted rules-note">{PHONE_NOTE}</p>
      {SECTIONS.map((s) => (
        <section key={s.name} className="card" aria-label={s.name}>
          <h2>{s.name}</h2>
          <div>
            {TASKS.filter((t) => s.tasks.some((x) => x.id === t.id)).map((t) => (
              <details key={t.id} className="task" open={open.includes(t.id)} onToggle={(e) => toggle(t.id, e.currentTarget.open)}>
                <summary id={`how-${t.id}`}>{t.n}. {t.title}</summary>
                <HowToSteps task={t}>
                  {t.why && (
                    <div className="task-why"><i>Why:</i>
                      {t.why.map((id) => <button key={id} className="link-btn" onClick={() => onWhy(t.id, id)}>{RULES.find((r) => r.id === id).title.replace(/\.$/, '')}</button>)}
                    </div>
                  )}
                </HowToSteps>
              </details>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
