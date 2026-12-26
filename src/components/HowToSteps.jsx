import { pieces } from '../howTo.js'

const Text = ({ children }) => pieces(children).map((p, i) => (p.bold ? <b key={i}>{p.text}</b> : p.text))

// One task's steps, for the How to page and for "First time here?" on the sign-in page (#88). The words are in src/howTo.js.
// `children` goes last: the links to the rules behind it.
export default function HowToSteps({ task: t, children }) {
  return (
    <div className="task-steps">
      <ol>
        {t.steps.map((s, i) => (
          <li key={s}>
            <Text>{s}</Text>
            {t.table?.after === i + 1 && (
              <table>
                <thead><tr>{t.table.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                <tbody>{t.table.rows.map((row) => <tr key={row[0]}>{row.map((c) => <td key={c}><Text>{c}</Text></td>)}</tr>)}</tbody>
              </table>
            )}
          </li>
        ))}
      </ol>
      {t.tips && <ul>{t.tips.map((s) => <li key={s}><Text>{s}</Text></li>)}</ul>}
      {t.example && <p className="task-example"><i>Example:</i> <Text>{t.example}</Text></p>}
      {t.more?.map((m) => <p key={m.text}>{m.ask && <><i>{m.ask}</i> </>}<Text>{m.text}</Text></p>)}
      {children}
    </div>
  )
}
