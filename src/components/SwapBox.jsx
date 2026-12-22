import { useEffect, useRef, useState } from 'react'
import { rpc } from '../supabase.js'
import { long, short, dayList, monthName, todayIso } from '../dates.js'
import { daysOff, daysOffText } from '../timeOff.js'
import { postCallAfter, postCallText } from '../postCall.js'
import { swapKind, swapMoves, upcomingByPackage } from '../swaps.js'

const lower = (s) => s[0].toLowerCase() + s.slice(1)

// Swapping from the day pop-up (#36). On your own day: give it away, or trade it for one of theirs. On someone else's
// day: just ask for it, or offer one of yours in return. `holder` is whoever has the day, and `pkg` its whole package.
export default function SwapBox({ data, day, holder, pkg, note, noteField, busy, act }) {
  const me = data.me
  const mine = holder === me.id
  const [picked, setPicked] = useState('')
  const [scope, setScope] = useState('day')
  const [trade, setTrade] = useState(false)
  const [back, setBack] = useState([]) // the other side of a trade
  const other = mine ? picked : holder
  const ini = data.peopleById[other]?.initials ?? '?'

  // What's past is past: only days still to come can be swapped.
  const held = pkg.filter((d) => data.assignments[d]?.person_id === holder && d >= todayIso())
  const days = scope === 'day' || held.length < 2 ? [day] : held
  // The days a trade can move the other way. A day that changed hands since it was ticked drops out by itself.
  const choices = other ? upcomingByPackage(data, mine ? other : me.id) : []
  const inReturn = trade ? back.filter((d) => choices.flat().includes(d)).sort() : []
  const give = mine ? days : inReturn
  const take = mine ? inReturn : days
  const it = days.length > 1 ? 'them' : 'it'
  const kind = trade ? 'trade' : swapKind(give, take)
  const ready = other && (!trade || inReturn.length > 0)

  // Taking a call ends time off on that day, whichever of you it is.
  const theyreOff = other ? daysOffText(data, other, give) : ''
  const imOff = daysOffText(data, me.id, take)
  // Post-call (#60, #62), judged on who has what after the swap. A warning: the two of you decide.
  const theyrePostCall = other ? postCallText(postCallAfter(data, other, give, take), ini) : ''
  const imPostCall = postCallText(postCallAfter(data, me.id, take, give))

  const send = () => act(() => rpc('propose_swap', { p_to: other, p_give: give, p_take: take, p_note: note || null }),
    `${{
      give: `Asked ${ini} to take ${dayList(give)}.`,
      ask: `Asked ${ini} for ${dayList(take)}.`,
      trade: `Trade offered to ${ini}. ${swapMoves(data, { from: me.id, to: other, give, take })}`,
    }[kind]} ${kind === 'trade' ? 'Nothing changes until they confirm.' : 'It takes effect when they confirm.'}`)

  return (
    <div className="swap-box">
      <h3>{mine ? 'Swap this call' : `Swap with ${ini}`}</h3>
      {mine && (
        <label className="small">Swap with
          <select value={picked} onChange={(e) => { setPicked(e.target.value); setBack([]) }}>
            <option value="">Choose…</option>
            {data.people.filter((p) => p.id !== me.id).map((p) => (
              <option key={p.id} value={p.id}>{p.initials}{daysOff(data, p.id, days).length > 0 && ' (off)'}</option>
            ))}
          </select>
        </label>
      )}
      {held.length > 1 && (
        <fieldset className="radios">
          <legend className="small">Days</legend>
          <label><input type="radio" name="swap-days" checked={scope === 'day'} onChange={() => setScope('day')} /> Just {long(day)}</label>
          <label><input type="radio" name="swap-days" checked={scope === 'all'} onChange={() => setScope('all')} /> All {mine ? 'my' : `${ini}'s`} days in this package ({dayList(held)})</label>
        </fieldset>
      )}
      {other && (
        <fieldset className="radios">
          <legend className="small">{mine ? 'Give away, or trade?' : 'Ask for, or trade?'}</legend>
          <label><input type="radio" name="swap-kind" checked={!trade} onChange={() => setTrade(false)} /> {mine ? `Give ${it} away` : `Just ask for ${it}`}</label>
          <label><input type="radio" name="swap-kind" checked={trade} onChange={() => setTrade(true)} /> {mine ? `Trade for one of ${ini}'s days` : 'Trade: offer one of my days in return'}</label>
        </fieldset>
      )}
      {other && trade && (
        <DayChoices key={other} data={data} choices={choices} near={day} picked={inReturn} onPick={setBack}
          legend={mine ? `${ini}'s days you'd take` : `Your days ${ini} would take`}
          none={mine ? `${ini} has no call days coming up to trade.` : 'You have no call days coming up to offer.'}
          offWho={mine ? "you're off" : `${ini} is off`} off={(d) => daysOff(data, mine ? me.id : other, [d]).length > 0} />
      )}
      {theyreOff && <p className="heads-up">{ini} is {theyreOff}. You can still ask. If they confirm, they're on call and no longer off then.</p>}
      {imOff && <p className="heads-up">You're {imOff}. If {ini} confirms, you're on call and no longer off then.</p>}
      {theyrePostCall && <p className="heads-up">After this swap: {theyrePostCall}. You can still ask, and {ini} decides.</p>}
      {imPostCall && <p className="heads-up">After this swap: {lower(imPostCall)}. You can still ask.</p>}
      {ready && (
        <p className="moves"><b>{swapMoves(data, { from: me.id, to: other, give, take })}</b>
          {kind === 'give' && " You don't take a day back."}{kind === 'ask' && ` ${ini} doesn't get a day back.`}</p>
      )}
      <p className="muted small">{other ? ini : 'The other person'} gets an email and confirms or declines{trade ? ' the whole trade' : ''}. Nothing changes until they confirm.</p>
      {noteField}
      <button className="btn" disabled={busy || !ready} onClick={send}>
        {trade ? `Offer ${ini} this trade` : !mine ? `Ask ${ini} for ${it}` : `Ask ${other ? ini : 'someone'} to take ${it}`}</button>
    </div>
  )
}

// Someone's days still to come, a weekend package at a time, to tick one or more. Opens at the days near `near`.
function DayChoices({ data, choices, near, picked, onPick, legend, none, off, offWho }) {
  const list = useRef(null)
  useEffect(() => {
    const at = [...(list.current?.children ?? [])].find((el) => el.dataset.last >= near)
    if (at) list.current.scrollTop = at.offsetTop - 8 // the list's own padding
  }, [near])
  if (choices.length === 0) return <p className="small">{none}</p>
  const set = (days, on) => onPick(on ? [...new Set([...picked, ...days])] : picked.filter((d) => !days.includes(d)))
  const monthOf = (d) => monthName(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1)
  return (
    <fieldset className="day-choices">
      <legend className="small">{legend} (one or more)</legend>
      <div className="day-choices-list" ref={list}>
        {choices.map((group, i) => (
          <div key={group[0]} data-last={group.at(-1)}>
            {(i === 0 || monthOf(group[0]) !== monthOf(choices[i - 1][0])) && <div className="muted small strong">{monthOf(group[0])}</div>}
            {group.length > 1 && (
              <label className="whole"><input type="checkbox" checked={group.every((d) => picked.includes(d))} onChange={(e) => set(group, e.target.checked)} />
                All {group.length} of these days</label>
            )}
            <div className="days">
              {group.map((d) => (
                <label key={d}><input type="checkbox" checked={picked.includes(d)} onChange={(e) => set([d], e.target.checked)} />
                  {short(d)}{off(d) && ` (${offWho})`}</label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </fieldset>
  )
}
