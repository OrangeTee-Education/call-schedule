import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { rpc, supabase } from './supabase.js'
import Login from './components/Login.jsx'
import EmailLink, { readEmailLink } from './components/EmailLink.jsx'
import CalendarPage from './components/CalendarPage.jsx'
import CountsPage from './components/CountsPage.jsx'
import MyRequests from './components/MyRequests.jsx'
import HowToPage from './components/HowToPage.jsx'
import RulesPage from './components/RulesPage.jsx'
import HistoryPage from './components/HistoryPage.jsx'
import Approvals, { canDecide, isScheduler as schedulerIn } from './components/Approvals.jsx'
import Settings from './components/Settings.jsx'
import PhoneMenu from './components/PhoneMenu.jsx'
import { pad, todayIso } from './dates.js'
import { firstAsked, isWaiting } from './timeOff.js'
import { stillOpen } from './swaps.js'
import { unseenChanges } from './myRequests.js'
import { usePhone } from './phone.js'
import { AccountStatus, SetPassword } from './components/AccountStatus.jsx'

const CHECK_EVERY = 60_000 // how often to look for other people's changes while the app is on screen
const ACTIVE = ['pending', 'approved', 'withdrawal_pending']

function readLink() {
  const [, id, month, swap] = window.location.hash.match(/^#(?:request=([\w-]+)|month=(\d{4}-(?:0[1-9]|1[0-2]))|swap=([\w-]+))$/) ?? []
  return id ? { id } : month ? { month } : swap ? { swap } : null
}

async function fetchAll() {
  const q = (p) => p.then(({ data, error }) => {
    if (error) throw new Error(error.message)
    return data
  })
  const myId = await q(supabase.rpc('my_person_id'))
  if (!myId) return { me: null, accountRequest: await q(supabase.rpc('my_account_request')) }
  const [people, roles, holidays, settings, assignments, unavailable, requests, swaps, counts, accountRequests, drafts, monthSaves, contacts, notes, mine] = await Promise.all([
    // Not email or notify: those are private (#6), and come from contact_details below.
    q(supabase.from('people').select('id, initials, full_name, auth_user_id, active_from, active_to, created_at').order('initials')),
    q(supabase.from('user_roles').select('*')),
    q(supabase.from('holidays').select('*')),
    q(supabase.from('settings').select('*')),
    q(supabase.from('assignments').select('*')),
    q(supabase.from('unavailable_days').select('*')),
    // Not the notes: those are for the person and the schedulers (#8), and come from visible_notes below.
    q(supabase.from('requests').select('id, person_id, type, days, status, approver_role, created_at, decided_by, decided_at, taken_back_by, taken_back_at, put_back_by').order('created_at', { ascending: false })),
    q(supabase.from('swaps').select('id, from_person, to_person, give_days, take_days, status, created_at, responded_at').order('created_at', { ascending: false })),
    q(supabase.from('counts').select('*')),
    q(supabase.from('account_requests').select('*').eq('status', 'pending').order('created_at')), // empty unless a scheduler
    q(supabase.from('month_drafts').select('*')), // only your own: a month you're building (#32)
    q(supabase.from('month_saves').select('*').order('saved_at')),
    q(supabase.rpc('contact_details')), // your own email and settings (the schedulers get everyone's)
    q(supabase.rpc('visible_notes')),
    q(supabase.rpc('my_page')), // what other people did that touches you, and every step on your requests and swaps (#84)
  ])
  for (const r of requests) Object.assign(r, notes.requests[r.id])
  for (const s of swaps) Object.assign(s, notes.swaps[s.id])
  const peopleById = Object.fromEntries(people.map((p) => [p.id, p]))
  const rolesOf = (id) => new Set(roles.filter((r) => r.person_id === id).map((r) => r.role))
  return {
    people,
    peopleById,
    rolesOf,
    me: { ...peopleById[myId], ...contacts.find((c) => c.person_id === myId) },
    myRoles: rolesOf(myId),
    holidays: Object.fromEntries(holidays.map((h) => [h.observed_date, h])),
    settings: Object.fromEntries(settings.map((s) => [s.year, s])),
    assignments: Object.fromEntries(assignments.map((a) => [a.day, a])),
    unavailable,
    requests,
    activeRequests: requests.filter((r) => ACTIVE.includes(r.status)).sort(firstAsked), // so a day shows the first request on top (#72)
    swaps,
    counts,
    accountRequests,
    drafts: Object.fromEntries(drafts.map((d) => [d.month.slice(0, 7), d])),
    monthSaves,
    ...mine, // entries, log and acknowledged, for My requests
  }
}

// The same data, with these entries seen (#84).
const withSeen = (data, ids) => ({ ...data, entries: data.entries?.map((e) => (ids.has(e.id) ? { ...e, seen: true } : e)) })
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`

// The app's copy of your drafts (#32), with this month's days in it. No days, no draft, as in the database.
function withDraft(drafts, ym, days) {
  const { [ym]: old, ...rest } = drafts
  return Object.keys(days).length ? { ...rest, [ym]: { ...old, days } } : rest
}

export default function App() {
  const phone = usePhone()
  const [session, setSession] = useState(undefined)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('calendar')
  const [visit, setVisit] = useState(0) // clicking My requests while it's open is a new visit to it (#84)
  const [month, setMonth] = useState(null) // the month someone moved the calendar to; null shows the current one
  const [historyMonth, setHistoryMonth] = useState(null) // the month a day's pop-up opened History on ('2027-04'); null follows the calendar
  const [howPlaces, setHowPlaces] = useState({}) // where they are in each task on the How to page, still there after a look at another page (#88)
  const [why, setWhy] = useState(null) // the "why" link they followed there: { task, rule }, and just { task } once they're back
  const [building, setBuilding] = useState(false) // a scheduler is building the month on screen (#32)
  const [recovering, setRecovering] = useState(false)
  const [emailLink, setEmailLink] = useState(readEmailLink)
  const [loginMode, setLoginMode] = useState('signin')
  const [focus, setFocus] = useState(null) // what to open on the calendar: a request { id }, a month { month: '2027-02' }, or a swap offer { swap: id } (#75)
  // A link to a request (#request=<id>), as the Approvals list and the emails (#6) use, or to a month (#month=2027-02), as
  // the reminder emails do (#7), or to a swap offer (#swap=<id>), as the swap emails do (#75). Read once, then dropped.
  const [linked, setLinked] = useState(readLink)
  useEffect(() => { // and a link followed while the app is open (the practice outbox)
    const follow = () => { const to = readLink(); if (to) setLinked({ ...to, whileOpen: true }) }
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
      setSession(s)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  // Loads can overlap (a background check and your own change), so number them and never let an older one replace a newer one.
  const loads = useRef({ started: 0, shown: 0 })
  // A draft is saved after every click, without loading everything again. So keep it here too, until a load that began after
  // it was saved. Otherwise Stop building, then Continue, would start from an older draft, and the next click would save over
  // the newer one (#75). keepDraft returns what to call once it's saved.
  const kept = useRef({}) // '2027-02' → { days, until: the last load that may not have it }
  const keepDraft = useCallback((ym, days) => {
    const k = { days, until: Infinity }
    kept.current[ym] = k
    setData((d) => d && { ...d, drafts: withDraft(d.drafts, ym, days) })
    return () => { k.until = loads.current.started }
  }, [])
  // Entries this page has marked as seen (#84), so a load that began before that can't bring the number back. If marking
  // fails, the number stays, and leaving the page tries again.
  const seen = useRef(new Set())
  const markSeen = useCallback((ids) => {
    const mine = seen.current
    const left = ids.filter((id) => !mine.has(id))
    if (left.length === 0) return
    rpc('mark_entries_seen', { p_ids: left }).then(() => {
      for (const id of left) mine.add(id)
      if (mine === seen.current) setData((d) => d && withSeen(d, mine)) // still the same person
    }, () => {})
  }, [])
  const load = useCallback(async () => {
    const n = ++loads.current.started
    const fresh = await fetchAll()
    if (n < loads.current.shown) return
    loads.current.shown = n
    for (const [ym, k] of Object.entries(kept.current)) {
      if (n > k.until) delete kept.current[ym]
      else fresh.drafts = withDraft(fresh.drafts, ym, k.days)
    }
    setData(withSeen(fresh, seen.current))
    setError('')
  }, [])

  const reload = useCallback(async () => {
    try {
      await load()
    } catch (e) {
      setError(e.message)
    }
  }, [load])

  // Load once per person. The session object itself is replaced every time the sign-in is renewed.
  const userId = session?.user.id
  useEffect(() => {
    loads.current.shown = loads.current.started + 1 // ignore anything still loading for whoever was signed in before
    kept.current = {}
    seen.current = new Set()
    setData(null)
    setMonth(null)
    setBuilding(false)
    setHowPlaces({})
    setWhy(null)
    if (userId) reload()
  }, [userId, reload])

  // Pick up other people's changes: once a minute while the app is on screen, and on coming back to it.
  // A failed check changes nothing on screen; the next one tries again.
  useEffect(() => {
    if (!userId) return
    let last = Date.now()
    const check = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 2000) return
      last = Date.now()
      load().catch(() => {})
    }
    const timer = setInterval(check, CHECK_EVERY)
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      window.removeEventListener('focus', check)
    }
  }, [userId, load])

  // Show a request on the calendar: opens its day at that request (#44). A new object each time, so asking twice works.
  const openRequest = useCallback((id) => {
    setTab('calendar')
    setFocus({ id })
  }, [])
  // The same for a swap offer (#75). It's about the schedule as it is, so building stops; the draft is kept.
  const openSwap = useCallback((swap) => {
    setBuilding(false)
    setTab('calendar')
    setFocus({ swap })
  }, [])
  useEffect(() => {
    if (!linked || !data?.me) return
    if (linked.whileOpen) { // the email may be newer than what's on screen, so load first
      load().catch(() => {}).then(() => setLinked((l) => (l === linked ? { ...l, whileOpen: false } : l)))
      return
    }
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    setLinked(null)
    if (linked.month) { setTab('calendar'); setFocus({ month: linked.month }) }
    else if (data.requests.some((r) => r.id === linked.id)) openRequest(linked.id)
    else if (data.swaps.some((s) => s.id === linked.swap)) openSwap(linked.swap)
  }, [linked, data, load, openRequest, openSwap])

  const approvalsCount = useMemo(() => {
    if (!data?.me) return 0
    return data.requests.filter((r) => isWaiting(r) && canDecide(r, data)).length
      + data.accountRequests.length
  }, [data])
  // On My requests: swaps someone offered you, waiting for your answer (#29), and entries you haven't seen (#84).
  const swapsCount = data?.me ? data.swaps.filter((s) => s.to_person === data.me.id && stillOpen(s)).length : 0
  const newCount = data?.me ? unseenChanges(data.entries) : 0
  const mineCount = swapsCount + newCount
  const mineWords = [swapsCount && `${plural(swapsCount, 'swap')} waiting for your answer`, newCount && plural(newCount, 'new change')].filter(Boolean).join(', ')

  // Drop the one-time link from the address bar, so a refresh or bookmark doesn't bring it back.
  function closeEmailLink() {
    window.history.replaceState(null, '', window.location.pathname)
    setEmailLink(null)
  }
  async function leaveEmailLink(mode) {
    setLoginMode(mode)
    // Someone already signed in on this computer would skip the sign-in page, so sign them out to ask for a new link.
    if (mode !== 'signin') await supabase.auth.signOut({ scope: 'local' })
    closeEmailLink()
  }

  if (session === undefined) return null
  if (emailLink) return <EmailLink link={emailLink} onDone={closeEmailLink} onLeave={leaveEmailLink} />
  if (!session) return <Login initialMode={loginMode} />
  if (recovering) return <SetPassword onDone={() => setRecovering(false)} />
  if (error) return <div className="page-msg">Couldn't load the schedule: {error} <button className="btn" onClick={reload}>Try again</button></div>
  if (!data) return <div className="page-msg">Loading…</div>
  if (!data.me) return <AccountStatus request={data.accountRequest} email={session.user.email} onRefresh={reload} />

  const isScheduler = schedulerIn(data)
  const roleLabel = data.myRoles.has('vacation_scheduler') ? ' · chair' : isScheduler ? ' · scheduler' : '' // the chair is one of the schedulers (#88)

  const tabs = [
    ['calendar', 'Calendar'],
    ['counts', 'Counts'],
    ['mine', 'My requests'],
    ...(isScheduler ? [['approvals', 'Approvals']] : []),
    ['history', 'History'],
    ['howto', 'How to'],
    ['rules', 'Rules'],
    ['settings', 'Settings'],
  ]

  const brand = <div className="brand">Call Schedule</div>
  const nav = (
    <nav aria-label="Main" className="nav">
      {tabs.map(([key, label]) => (
        <button key={key} className={'nav-link' + (tab === key ? ' active' : '')}
          aria-current={tab === key ? 'page' : undefined} onClick={() => { setHistoryMonth(null); setVisit((v) => v + 1); setWhy(null); setTab(key) }}>
          {label}
          {key === 'approvals' && approvalsCount > 0 && <span className="badge">{approvalsCount}</span>}
          {key === 'mine' && mineCount > 0 && (
            <span className="badge" title={mineWords}><span aria-hidden="true">{mineCount}</span><span className="sr"> {mineWords}</span></span>
          )}
        </button>
      ))}
    </nav>
  )
  const signedInAs = <>Signed in as <b>{data.me.initials}</b>{roleLabel}</>
  const whoami = (
    <div className="whoami">
      {phone ? <span>{signedInAs}</span> : signedInAs}
      <button className="link-btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
    </div>
  )

  return (
    <div>
      <header className="topbar">
        {phone
          ? <>{brand}<PhoneMenu count={approvalsCount + mineCount}>{nav}{whoami}</PhoneMenu></>
          : <><div className="topbar-left">{brand}{nav}</div>{whoami}</>}
      </header>
      <main className="main">
        {tab === 'calendar' && <CalendarPage data={data} reload={reload} month={month} setMonth={setMonth} openCounts={() => setTab('counts')}
          isScheduler={isScheduler} building={isScheduler && building} setBuilding={setBuilding} keepDraft={keepDraft} focus={focus} focusDone={() => setFocus(null)} openRequest={openRequest}
          openHistory={(m) => { setHistoryMonth(m); setTab('history') }} />}
        {tab === 'counts' && <CountsPage data={data} year={month?.y ?? Number(todayIso().slice(0, 4))} />}
        {tab === 'mine' && <MyRequests key={visit} data={data} reload={reload} openSwap={openSwap} markSeen={markSeen}
          openHistory={() => { setHistoryMonth(null); setTab('history') }} />}
        {tab === 'approvals' && <Approvals data={data} reload={reload} openRequest={openRequest} />}
        {tab === 'history' && <HistoryPage key={historyMonth} data={data} isScheduler={isScheduler}
          month={historyMonth ?? (month ? `${month.y}-${pad(month.m + 1)}` : todayIso().slice(0, 7))} />}
        {tab === 'howto' && <HowToPage places={howPlaces} setPlaces={setHowPlaces} back={why?.task}
          onWhy={(task, rule) => { setWhy({ task, rule }); setTab('rules') }} />}
        {tab === 'rules' && <RulesPage data={data} from={why?.rule} onBack={() => { setWhy({ task: why.task }); setTab('howto') }} />}
        {tab === 'settings' && <Settings data={data} reload={reload} />}
      </main>
    </div>
  )
}
