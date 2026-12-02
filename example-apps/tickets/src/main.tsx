/// <reference types="vite/client" />
import {
  createElement,
  useEffect,
  useRef,
  useState,
} from 'react'
import { createRoot } from 'react-dom/client'
import { THEME_CHANGE_EVENT, paintTheme } from '@featherbase/shop-floor/theme'
import { useSidebarRows, type SidebarIcon, type SidebarItem } from '@featherbase/shop-floor/sidebar'
import {
  action,
  read,
  ApiError,
  type Ticket,
  canManageApps,
  type Session,
  type Detail,
  type RecordData,
} from './api'
import './style.css'
import { configuredTypes, connectionNames, kindLabel, kinds, learnNames, learnTypes, person, short, stateLabel } from './ticket-words'
import { StatePill, isDone, tone } from './ticket-state'
import { CreateTicket } from './CreateTicket'
import { CaseFile, SETTINGS_HREF } from './CaseFile'

// #1385 (slice 4): the views and types are rows the shared sidebar draws from data. Each has an address on
// this page (#view=mine&type=it), so a row is a link and the list follows the address.
const VIEW_ICON: Record<string, SidebarIcon> = { all: 'inbox', mine: 'person', assigned: 'person-check' }
const VIEW_KEYS = ['all', 'mine', 'assigned']

/** The address of a view and a type on this page. */
export function listAddress(view: string, kind: string): string {
  const hash = new URLSearchParams()
  hash.set('view', view)
  if (kind) hash.set('type', kind)
  return `#${hash}`
}

/** The view and type the page's address names. */
function listInHash(): { view: string; kind: string } {
  const hash = new URLSearchParams(window.location.hash.slice(1))
  const view = hash.get('view') ?? ''
  return { view: VIEW_KEYS.includes(view) ? view : 'all', kind: hash.get('type') ?? '' }
}

/** #1233: what an empty view says, to the person it belongs to. "Assigned to me" lists open work only
 *  (its count and its default filter agree), so its empty state speaks of what is still to do. */
const EMPTY: Record<string, [string, string]> = {
  all: ['No tickets here yet', 'Create a request when you need a hand.'],
  mine: ["You haven't raised a ticket yet", 'Create a request when you need a hand.'],
  assigned: ['Nothing assigned to you right now', 'Tickets assigned to you show here until they are done.'],
}
const BUILT_IN_STATES = ['New', 'Needs verification', 'Awaiting approval', 'Approved', 'Rejected', 'Policy review', 'In progress', 'Resolved', 'Cancelled']
function App() {
  const [session, setSession] = useState<Session | null>(null),
    [tickets, setTickets] = useState<Ticket[]>([]),
    [everything, setEverything] = useState<Ticket[]>([]),
    // #1397: which parent each sub-ticket sits under; the queue lists only the parent.
    [under, setUnder] = useState<Record<string, string>>({}),
    [detail, setDetail] = useState<Detail | null>(null)
  // #1001: an emailed link opens its ticket.
  const [selected, setSelected] = useState(() => new URLSearchParams(window.location.search).get('ticket') ?? ''),
    [search, setSearch] = useState(''),
    [kind, setKind] = useState(() => listInHash().kind),
    [state, setState] = useState(''),
    [view, setView] = useState(() => listInHash().view)
  const [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [detailLoading, setDetailLoading] = useState(false),
    [busy, setBusy] = useState(false),
    [create, setCreate] = useState(false),
    [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)
  // #1233: at phone width the list and a ticket show one at a time; an emailed link opens the ticket.
  const [phone, setPhone] = useState<'list' | 'ticket'>(() => (new URLSearchParams(window.location.search).get('ticket') ? 'ticket' : 'list'))
  const queueSequence = useRef(0),
    detailSequence = useRef(0)
  const userId = session
    ? typeof session.user === 'string'
      ? session.user
      : session.user.row_id
    : ''
  const report = (e: unknown) =>
    setError(
      e instanceof Error
        ? e.message
        : 'Could not load Tickets. Please try again.',
    )
  useEffect(() => {
    Promise.all([read<Session>('session'), read<{ types: unknown }>('form'), canManageApps()])
      .then(([value, form, manage]) => {
        learnTypes(form.types)
        setSession({ ...value, canManage: manage })
      })
      .catch((e) => {
        report(e)
        setLoading(false)
      })
  }, [reload])
  useEffect(() => {
    if (!session) return
    const sequence = ++queueSequence.current
    const timeout = setTimeout(() => {
      setLoading(true)
      read<{ tickets: Ticket[]; under?: Record<string, string> }>('queue', {
        search,
        kind,
        state: state || (view === 'assigned' ? 'open' : ''),
        ...(view === 'assigned' ? { assigned_to: userId } : {}),
      })
        .then((result) => {
          if (sequence === queueSequence.current) {
            learnNames((result as { names?: unknown }).names)
            setTickets(result.tickets)
            setUnder(result.under ?? {})
            setSelected((id) => id || result.tickets[0]?.row_id || '')
          }
        })
        .catch((e) => {
          if (sequence === queueSequence.current) report(e)
        })
        .finally(() => {
          if (sequence === queueSequence.current) setLoading(false)
        })
    }, 180)
    return () => {
      clearTimeout(timeout)
      queueSequence.current++
    }
  }, [session, search, kind, state, view, reload, userId])
  useEffect(() => {
    if (!session) return
    let current = true
    read<{ tickets: Ticket[]; names?: unknown }>('queue', {})
      .then((result) => {
        if (!current) return
        learnNames(result.names)
        setEverything(result.tickets)
      })
      .catch((e) => {
        if (current) report(e)
      })
    return () => {
      current = false
    }
  }, [session, reload])
  useEffect(() => {
    const sequence = ++detailSequence.current
    setDetail((current) =>
      current?.ticket.row_id === selected ? current : null,
    )
    if (!selected) {
      setDetailLoading(false)
      return
    }
    setDetailLoading(true)
    read<Detail>('detail', { row_id: selected })
      .then((value) => {
        if (sequence === detailSequence.current) {
          learnNames(value.names)
          setDetail(value)
        }
      })
      .catch((e) => {
        if (sequence === detailSequence.current) report(e)
      })
      .finally(() => {
        if (sequence === detailSequence.current) setDetailLoading(false)
      })
    return () => {
      detailSequence.current++
    }
  }, [selected, reload])
  async function mutate(name: string, payload: RecordData) {
    if (!detail || busy || detailLoading) return false
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action(name, {
        ...payload,
        row_id: detail.ticket.row_id,
        updated_at: detail.ticket.updated_at,
      })
      setNotice('Saved.')
      setReload((n) => n + 1)
      return true
    } catch (e) {
      report(e)
      if (e instanceof ApiError && e.status === 409) {
        setNotice(
          'The case changed. Review the refreshed version before trying again.',
        )
        setReload((n) => n + 1)
      }
      return false
    } finally {
      setBusy(false)
    }
  }
  const visible = tickets.filter(
    (ticket) => view !== 'mine' || ticket.owner === userId,
  )
  // The open ticket is always one the list shows, or a sub-ticket of one (#1397):
  // a filter that hides it moves to the first ticket shown, or to none.
  const visibleIds = visible.map((ticket) => ticket.row_id).join(' ')
  useEffect(() => {
    if (loading) return
    setSelected((id) =>
      visible.some((ticket) => ticket.row_id === id || ticket.row_id === under[id]) ? id : (visible[0]?.row_id ?? ''),
    )
  }, [visibleIds, loading])
  // Sidebar counts: one unfiltered queue read, counted here.
  const inView = (ticket: Ticket, name: string) =>
    name === 'mine'
      ? ticket.owner === userId
      : name === 'assigned'
        ? ticket.assigned_to === userId && !isDone(ticket)
        : true
  const views = [
    ['all', 'All Tickets'],
    ['mine', 'My Requests'],
    // #1492: anyone work can be assigned to (support or the assignees setting) sees what is assigned to them.
    ...(session?.capabilities.support || session?.capabilities.assignable ? [['assigned', 'Assigned To Me']] : []),
  ] as const
  const viewName = views.find(([key]) => key === view)?.[1] ?? 'All Tickets'
  const typeCounts = new Map<string, number>()
  for (const ticket of everything)
    if (inView(ticket, view))
      typeCounts.set(ticket.kind, (typeCounts.get(ticket.kind) ?? 0) + 1)
  const typeKeys = [
    ...new Set([
      ...Object.keys(kinds),
      ...Object.values(configuredTypes).filter((type) => type.enabled !== false).map((type) => type.key),
      ...[...typeCounts.keys()].sort(),
      ...(kind ? [kind] : []),
    ]),
  ]
  // The states the list can hold: the chosen type's own, else every type's.
  const stateOptions = configuredTypes[kind]
    ? configuredTypes[kind].states
    : kind
      ? BUILT_IN_STATES
      : [...new Set([...BUILT_IN_STATES, ...Object.values(configuredTypes).flatMap((type) => type.states)])]
  // A state the chosen type can't hold would leave the list empty with nothing
  // on screen to explain it.
  useEffect(() => {
    if (state && !stateOptions.includes(state)) setState('')
  }, [kind])
  const connections =
    session?.connections && typeof session.connections === 'object'
      ? (session.connections as Record<string, unknown>)
      : {}
  const unconfigured = Object.entries(connections)
    .filter(([, status]) => status !== 'configured')
    .map(([key]) => connectionNames[key] ?? stateLabel(key))
  // The address leads: a row's link moves it, and the list follows (a type's row again clears the type).
  useEffect(() => {
    const follow = () => {
      const named = listInHash()
      setView(named.view)
      setKind(named.kind)
    }
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  const viewRows: SidebarItem[] = views.map(([key, name]) => ({
    id: key,
    label: name,
    address: listAddress(key, kind),
    icon: VIEW_ICON[key] ?? 'list',
    count: everything.filter((ticket) => inView(ticket, key)).length,
  }))
  const typeRows: SidebarItem[] = typeKeys.map((key) => ({
    id: `type-${key}`,
    label: kindLabel(key),
    address: listAddress(view, kind === key ? '' : key),
    icon: 'tag',
    count: typeCounts.get(key) ?? 0,
  }))
  useSidebarRows({
    current: [listAddress(view, kind), ...(kind ? [listAddress(view, '')] : [])],
    sections: [
      { id: 'views', items: viewRows },
      // #1248: in the rail, Types folds into one icon whose menu lists them.
      { id: 'types', title: 'Types', icon: 'tag', items: typeRows },
    ],
  })
  const connectionStatus = session && (
    <span
      className="connection-status"
      role="status"
      title={
        unconfigured.length
          ? `Not set up: ${unconfigured.join(', ')}. Tickets works by hand until they are.`
          : 'All connections are set up.'
      }
    >
      <span className={`dot ${unconfigured.length ? 'tone-caution' : 'tone-positive'}`} aria-hidden="true" />
      {unconfigured.length ? 'Connections Not Set Up' : 'Connections Ready'}
      {unconfigured.length > 0 && session.canManage && (
        <>
          {' · '}
          <a href={SETTINGS_HREF}>Set Up</a>
        </>
      )}
    </span>
  )
  const newTicket = (
    <button
      className="primary"
      disabled={!session}
      onClick={() => setCreate(true)}
    >
      + New ticket
    </button>
  )
  return (
    <div className="tickets-shell">
      {createElement('featherbase-sidebar', { className: 'tickets-sidebar', 'aria-label': 'Ticket views' })}
      <main className="tickets-main">
        <div className="toolbar">
          <h1>
            <span className="toolbar-name">
              {viewName}
              {kind && <span className="toolbar-type"> · {kindLabel(kind)}</span>}
            </span>
            <span className="count">{visible.length}</span>
          </h1>
          <input
            type="search"
            aria-label="Search tickets"
            placeholder="Search tickets"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Filter by state"
            value={state}
            onChange={(e) => setState(e.target.value)}
          >
            <option value="">
              {view === 'assigned' ? 'Open work' : 'All states'}
            </option>
            {stateOptions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <span className="toolbar-end">{connectionStatus}{newTicket}</span>
        </div>
        {error && (
          <div role="alert" className="error banner">
            {error}
            <button
              onClick={() => {
                setError('')
                setReload((n) => n + 1)
              }}
            >
              Retry / refresh
            </button>
            {!session && (
              <a href="/featherbase/login?next=%2Ftickets%2F">Sign in</a>
            )}
          </div>
        )}
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        <section className={`split phone-${phone}`}>
          <div
            className="ticket-list"
            aria-busy={loading}
            aria-label="Tickets"
          >
            {loading && (
              <div className="loading" role="status">
                Loading queue…
              </div>
            )}
            {!loading && !visible.length && (
              <div className="empty">
                {/* #1233: an empty view speaks to whoever is looking at it. */}
                <h3>{search || kind || state ? 'No matching tickets' : EMPTY[view]?.[0] ?? EMPTY.all[0]}</h3>
                <p>{search || kind || state ? 'Try another search, state or type.' : EMPTY[view]?.[1] ?? EMPTY.all[1]}</p>
              </div>
            )}
            {visible.map((ticket) => (
              <button
                key={ticket.row_id}
                className={`ticket${selected === ticket.row_id || under[selected] === ticket.row_id ? ' selected' : ''}${isDone(ticket) ? ' done' : ''}`}
                aria-pressed={selected === ticket.row_id || under[selected] === ticket.row_id}
                onClick={() => {
                  if (!busy) {
                    setSelected(ticket.row_id)
                    setPhone('ticket')
                    setNotice('')
                  }
                }}
              >
                {/* #1233 (UX spec 1): the summary leads; ID · type · assignee follow; the state at the right. */}
                <span className="ticket-top">
                  <span className="ticket-title" title={ticket.title}>{ticket.title}</span>
                  <StatePill ticket={ticket} />
                </span>
                <span className="ticket-meta">
                  {[short(ticket.row_id), kindLabel(ticket.kind), ticket.assigned_to ? person(ticket.assigned_to) : 'Unassigned',
                    // #1397: a parent counts its sub-tickets; a sub-ticket a search found names its parent.
                    ...(ticket.sub_tickets ? [`${ticket.sub_tickets.count} ${ticket.sub_tickets.count === 1 ? 'sub-ticket' : 'sub-tickets'}, ${ticket.sub_tickets.open} open`] : []),
                    ...(ticket.parent_ticket ? [`under ${short(ticket.parent_ticket)}`] : [])]
                    .map((part, i) => <span key={i}>{i > 0 && ' · '}<span className={i === 2 && !ticket.assigned_to ? 'meta-part unassigned' : 'meta-part'}>{part}</span></span>)}
                </span>
              </button>
            ))}
          </div>
          <article className="detail" aria-busy={detailLoading || busy}>
            <button type="button" className="link-button back-to-list" onClick={() => setPhone('list')}>← All tickets</button>
            {detailLoading && !detail ? (
              <div className="empty" role="status">
                Loading ticket…
              </div>
            ) : detail && session ? (
              <CaseFile
                key={detail.ticket.row_id}
                detail={detail}
                session={session}
                mutate={mutate}
                busy={busy || detailLoading}
                open={(id) => { setSelected(id); setNotice('') }}
              />
            ) : (
              <div className="empty detail-empty">
                <p>Select a ticket</p>
              </div>
            )}
          </article>
        </section>
      </main>
      {create && (
        <CreateTicket
          close={() => setCreate(false)}
          created={async (id) => {
            setSelected(id)
            setReload((n) => n + 1)
            setNotice('Ticket created and saved to the server.')
          }}
        />
      )}
    </div>
  )
}
// The shared top bar tells the page which theme it painted: on <html> once it
// has painted, and with an event on each change.
const painted = document.documentElement.getAttribute('data-featherbase-theme')
paintTheme(painted === 'light' || painted === 'dark' ? painted : 'device')
window.addEventListener(THEME_CHANGE_EVENT, (event) => {
  const theme = (event as CustomEvent<{ theme: 'light' | 'dark' }>).detail?.theme
  if (theme === 'light' || theme === 'dark') paintTheme(theme)
})
createRoot(document.getElementById('root')!).render(<App />)
