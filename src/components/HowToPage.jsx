import { useEffect } from 'react'
import { PHONE_NOTE, SECTIONS, TASKS } from '../howTo.js'
import { RULES } from '../rules.js'
import { goTo } from './RulesPage.jsx'
import HowToSteps from './HowToSteps.jsx'

// How to do each task in the app (#88), for everyone. What it says is in src/howTo.js. Each task is one line that opens to its
// steps, one at a time with a picture. `places` is where someone is in each task they opened, { id: { open, step, more } }.
// App.jsx keeps it, so a task is still open at the same step after a look at another page.
// `onWhy(task, rule)` goes to that rule on the Rules page, and `back` is the task someone comes back to from there.
export default function HowToPage({ places, setPlaces, back, onWhy }) {
  useEffect(() => { if (back) goTo(`how-${back}`) }, []) // eslint-disable-line react-hooks/exhaustive-deps -- only on arriving
  const setPlace = (id, change) => setPlaces((all) => ({ ...all, [id]: { ...all[id], ...change } }))
  return (
    <div className="stack how-page">
      <h1 className="month-title">How to</h1>
      <p className="muted rules-note">{PHONE_NOTE}</p>
      {SECTIONS.map((s) => (
        <section key={s.name} className="card" aria-label={s.name}>
          <h2>{s.name}</h2>
          <div>
            {TASKS.filter((t) => s.tasks.some((x) => x.id === t.id)).map((t) => (
              <details key={t.id} className="task" open={!!places[t.id]?.open}
                onToggle={(e) => { if (e.target === e.currentTarget) setPlace(t.id, { open: e.currentTarget.open }) }}>
                <summary id={`how-${t.id}`}>{t.n}. {t.title}</summary>
                {places[t.id]?.open && <HowToSteps task={t} place={places[t.id]} setPlace={(p) => setPlace(t.id, p)}>
                  {t.why && (
                    <div className="task-why"><i>Why:</i>
                      {t.why.map((id) => <button key={id} className="link-btn" onClick={() => onWhy(t.id, id)}>{RULES.find((r) => r.id === id).title.replace(/\.$/, '')}</button>)}
                    </div>
                  )}
                </HowToSteps>}
              </details>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
