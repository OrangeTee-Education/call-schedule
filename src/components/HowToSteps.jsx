import { pictureOf, pieces } from '../howTo.js'
import { PHONE } from '../phone.js'

const Text = ({ children }) => pieces(children).map((p, i) => (p.bold ? <b key={i}>{p.text}</b> : p.text))
const picture = (...which) => import.meta.env.BASE_URL + pictureOf(...which)

// One task, a step at a time: what to do and a picture of the screen, a phone's on a phone (#88). For the How to page and for
// "First time here?" on the sign-in page. The words are in src/howTo.js. `place` is where someone is in it, { step, more }: the
// step, from 0, and whether "Good to know" is open. Whoever shows this keeps it, and shows it only while its task is open, so the
// pictures of a closed task never load. `children` goes last in "Good to know": the rules behind it.
export default function HowToSteps({ task: t, place = {}, setPlace, children }) {
  const { step = 0, more = false } = place
  const last = t.steps.length - 1
  const s = t.steps[step]
  const go = (to) => { if (to >= 0 && to <= last) setPlace({ ...place, step: to }) }
  return (
    <div className="task-steps">
      <div className="step-says" aria-live="polite">
        <span className="step-n" aria-hidden="true">{step + 1}</span>
        <div>
          <p className="step-do"><Text>{s.say}</Text></p>
          {s.also && <p className="muted"><Text>{s.also}</Text></p>}
        </div>
      </div>
      {/* The key keeps the last step's picture from showing under this step's words. */}
      <picture key={step} className="step-pic">
        <source media={PHONE} srcSet={picture(t.id, step + 1, 'phone')} />
        <img src={picture(t.id, step + 1, 'computer')} alt={s.alt} />
      </picture>
      {/* aria-disabled, not disabled: the button someone just pressed keeps the keyboard's place at the end. */}
      <div className="step-nav">
        <button type="button" className="btn" aria-disabled={step === 0} onClick={() => go(step - 1)}>Back</button>
        <span>{step + 1} of {t.steps.length}</span>
        <button type="button" className="btn primary" aria-disabled={step === last} onClick={() => go(step + 1)}>Next</button>
      </div>
      {(t.tips || t.example || t.more || children) && (
        <details className="good-to-know" open={more} onToggle={(e) => { const on = e.currentTarget.open; if (on !== more) setPlace({ ...place, more: on }) }}>
          <summary>Good to know</summary>
          <div>
            {t.tips && <ul>{t.tips.map((x) => <li key={x}><Text>{x}</Text></li>)}</ul>}
            {t.example && <p className="task-example"><i>Example:</i> <Text>{t.example}</Text></p>}
            {t.more?.map((m) => <p key={m.text}>{m.ask && <><i>{m.ask}</i> </>}<Text>{m.text}</Text></p>)}
            {children}
          </div>
        </details>
      )}
    </div>
  )
}
