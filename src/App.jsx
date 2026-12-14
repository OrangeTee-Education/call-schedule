import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from './supabase.js'
import Login from './components/Login.jsx'
import CalendarPage from './components/CalendarPage.jsx'
import CountsPage from './components/CountsPage.jsx'
import MyRequests from './components/MyRequests.jsx'
import Approvals, { canDecide } from './components/Approvals.jsx'
import ImportSchedule from './components/ImportSchedule.jsx'
import Settings from './components/Settings.jsx'

const ACTIVE = ['pending', 'approved', 'withdrawal_pending']

async function fetchAll() {
  const q = (p) => p.then(({ data, error }) => {
    if (error) throw new Error(error.message)
    return data
  })
  const [people, roles, holidays, settings, assignments, unavailable, requests, swaps, counts, myId] = await Promise.all([
    q(supabase.from('people').select('*').order('initials')),
    q(supabase.from('user_roles').select('*')),
    q(supabase.from('holidays').select('*')),
    q(supabase.from('settings').select('*')),
    q(supabase.from('assignments').select('*')),
    q(supabase.from('unavailable_days').select('*')),
    q(supabase.from('requests').select('*').order('created_at', { ascending: false })),
    q(supabase.from('swaps').select('*').order('created_at', { ascending: false })),
    q(supabase.from('counts').select('*')),
    q(supabase.rpc('my_person_id')),
  ])
  const peopleById = Object.fromEntries(people.map((p) => [p.id, p]))
  const rolesOf = (id) => new Set(roles.filter((r) => r.person_id === id).map((r) => r.role))
  return {
    people,
    peopleById,
    rolesOf,
    me: myId ? peopleById[myId] : null,
    myRoles: myId ? rolesOf(myId) : new Set(),
    holidays: Object.fromEntries(holidays.map((h) => [h.observed_date, h])),
    settings: Object.fromEntries(settings.map((s) => [s.year, s])),
    assignments: Object.fromEntries(assignments.map((a) => [a.day, a])),
    unavailable,
    requests,
    activeRequests: requests.filter((r) => ACTIVE.includes(r.status)),
    swaps,
    counts,
  }
}

export default function App() {
  const [session, setSession] = useState(undefined)
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('calendar')

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => sub.subscription.unsubscribe()
  }, [])

  const reload = useCallback(async () => {
    try {
      setData(await fetchAll())
      setError('')
    } catch (e) {
      setError(e.message)
    }
  }, [])

  useEffect(() => {
    if (session) reload()
    else setData(null)
  }, [session, reload])

  const approvalsCount = useMemo(() => {
    if (!data?.me) return 0
    return data.requests.filter((r) => ['pending', 'withdrawal_pending'].includes(r.status) && canDecide(r, data)).length
  }, [data])

  if (session === undefined) return null
  if (!session) return <Login />
  if (error) return <div className="page-msg">Couldn't load the schedule: {error} <button className="btn" onClick={reload}>Try again</button></div>
  if (!data) return <div className="page-msg">Loading…</div>

  const isScheduler = ['call_scheduler', 'vacation_scheduler', 'admin'].some((r) => data.myRoles.has(r))
  const canImport = data.myRoles.has('admin') || data.myRoles.has('call_scheduler')
  const roleLabel = data.myRoles.has('vacation_scheduler') ? ' · vacation scheduler'
    : data.myRoles.has('call_scheduler') ? ' · call scheduler' : ''

  const tabs = [
    ['calendar', 'Calendar'],
    ['counts', 'Counts'],
    ['mine', 'My requests'],
    ...(isScheduler ? [['approvals', 'Approvals']] : []),
    ...(canImport ? [['import', 'Enter schedule']] : []),
    ['settings', 'Settings'],
  ]

  return (
    <div>
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand">Call Schedule</div>
          <nav aria-label="Main" className="nav">
            {tabs.map(([key, label]) => (
              <button key={key} className={'nav-link' + (tab === key ? ' active' : '')}
                aria-current={tab === key ? 'page' : undefined} onClick={() => setTab(key)}>
                {label}
                {key === 'approvals' && approvalsCount > 0 && <span className="badge">{approvalsCount}</span>}
              </button>
            ))}
          </nav>
        </div>
        <div className="whoami">
          {data.me ? <>Signed in as <b>{data.me.initials}</b>{roleLabel}</> : 'Signed in'}
          <button className="link-btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </header>
      {!data.me && (
        <div className="notice">Your sign-in isn't linked to a call taker yet, so you can look but not make requests. Ask the site admin to add your email to your initials.</div>
      )}
      <main className="main">
        {tab === 'calendar' && <CalendarPage data={data} reload={reload} openCounts={() => setTab('counts')} />}
        {tab === 'counts' && <CountsPage data={data} />}
        {tab === 'mine' && <MyRequests data={data} reload={reload} />}
        {tab === 'approvals' && <Approvals data={data} reload={reload} />}
        {tab === 'import' && <ImportSchedule data={data} reload={reload} />}
        {tab === 'settings' && <Settings data={data} reload={reload} />}
      </main>
    </div>
  )
}
