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
import { ago, configuredTypes, connectionNames, kindLabel, kinds, learnNames, learnTypes, person, short, stateLabel, time } from './ticket-words'
import { StatePill, isDone, tone } from './ticket-state'
import { overdue, waiting } from './targets'
import { CreateTicket } from './CreateTicket'
import { CaseFile, SETTINGS_HREF } from './CaseFile'
import { QueueTable, sorted, type BulkChange, type TableSort } from './QueueTable'
import { TeamQueues } from './TeamQueues'

// #1385 (slice 4): the views and types are rows the shared sidebar draws from data. Each has an address on
// this page (#view=mine&type=it), so a row is a link and the list follows the address.
const VIEW_ICON: Record<string, SidebarIcon> = { all: 'inbox', mine: 'person', assigned: 'person-check', unassigned: 'inbox', waiting: 'calendar', overdue: 'alert', team: 'people' }
const VIEW_KEYS = ['all', 'mine', 'assigned', 'unassigned', 'waiting', 'overdue', 'team']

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
  unassigned: ['Every open ticket has someone on it', 'Tickets nobody has taken yet show here.'],
  waiting: ['Nothing is waiting on a requester', 'A ticket shows here while support waits for its requester to answer.'],
  overdue: ['Nothing is overdue', 'An open ticket past its first-reply or resolve-by target shows here.'],
}
// #1569: a view shows as a list beside the open ticket (Split) or as a table. Assigned To Me opens in
// Split, every other view in Table; what a person picks for a view is remembered on their device.
type Layout = 'split' | 'table'
const LAYOUT_KEY = 'tickets.layout'
const storedLayouts = (): Record<string, Layout> => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}')
    return value && typeof value === 'object' ? (value as Record<string, Layout>) : {}
  } catch { return {} }
}
// #1535: the list opens on open work; Done and All states are one choice away.
const OPEN = 'open', DONE = 'done'
const SORTS: Record<string, [string, (a: Ticket, b: Ticket) => number]> = {
  oldest: ['Oldest first', (a, b) => raised(a) - raised(b)],
  newest: ['Newest first', (a, b) => raised(b) - raised(a)],
  updated: ['Last updated', (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)],
}
const raised = (ticket: Ticket) => Date.parse(ticket.created_at ?? ticket.updated_at)
/** Where the key was really pressed: inside the shared bar or sidebar, the page sees only their host element. */
const typing = (event: KeyboardEvent) => {
  const target = event.composedPath()[0]
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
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
    [state, setState] = useState(OPEN),
    // #1535: whose tickets ('' anyone, 'none' nobody's, or a person) and in what order.
    [who, setWho] = useState(''),
    [sort, setSort] = useState('oldest'),
    // A ticket that stays in the open list though it is done: the one a link opened, or one just closed here.
    [kept, setKept] = useState(() => new URLSearchParams(window.location.search).get('ticket') ?? ''),
    [view, setView] = useState(() => listInHash().view),
    [layouts, setLayouts] = useState(storedLayouts),
    [tableSort, setTableSort] = useState<TableSort>(null)
  const team = view === 'team'
  const layout: Layout = layouts[view] === 'split' || layouts[view] === 'table' ? layouts[view] : view === 'assigned' ? 'split' : 'table'
  const table = layout === 'table' && !team
  const chooseLayout = (next: Layout) => {
    const all = { ...layouts, [view]: next }
    setLayouts(all)
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(all)) } catch { /* the choice lasts this visit only */ }
    if (next === 'table') setSelected('')
  }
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
      read<{ tickets: Ticket[]; under?: Record<string, string> }>('queue', { search, kind })
        .then((result) => {
          if (sequence === queueSequence.current) {
            learnNames((result as { names?: unknown }).names)
            setTickets(result.tickets)
            setUnder(result.under ?? {})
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
  }, [session, search, kind, reload])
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
      setKept(detail.ticket.row_id)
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
  // Which view a ticket belongs to; whether it is open is the state filter's business.
  const inView = (ticket: Ticket, name: string) =>
    name === 'mine'
      ? ticket.owner === userId
      : name === 'assigned'
        ? ticket.assigned_to === userId
        : name === 'unassigned'
          ? !ticket.assigned_to
          : name === 'waiting'
            ? ticket.waiting_on === 'Requester'
            : name === 'overdue'
              ? overdue(ticket)
              : true
  // Open work hides what is done, except the ticket a link or the user's own move put on screen, and what a search finds.
  const inState = (ticket: Ticket) =>
    state === OPEN ? !isDone(ticket) || !!search.trim() || ticket.row_id === kept || under[kept] === ticket.row_id
      : state === DONE ? isDone(ticket)
        : !state || ticket.ticket_state === state
  const heldBy = (ticket: Ticket) => !who || (who === 'none' ? !ticket.assigned_to : ticket.assigned_to === who)
  const visible = tickets
    .filter((ticket) => inView(ticket, view) && inState(ticket) && heldBy(ticket))
    .sort((SORTS[sort] ?? SORTS.oldest)[1])
  // The open ticket is always one the list shows, or a sub-ticket of one (#1397):
  // a filter that hides it moves to the first ticket shown, or to none.
  const visibleIds = visible.map((ticket) => ticket.row_id).join(' ')
  useEffect(() => {
    if (loading) return
    setSelected((id) =>
      visible.some((ticket) => ticket.row_id === id || ticket.row_id === under[id]) ? id : table ? '' : (visible[0]?.row_id ?? ''),
    )
  }, [visibleIds, loading, table])
  // A table's ticket opens full width; moving to another view or type goes back to the table.
  const settled = useRef(false)
  useEffect(() => {
    if (settled.current && layout === 'table') setSelected('')
    settled.current = true
  }, [view, kind])
  // #1569: one change to every ticked ticket, each through the ticket's own edit, so every rule still holds.
  async function bulk(ids: string[], change: BulkChange) {
    if (busy || !ids.length) return
    setBusy(true)
    setError('')
    setNotice('')
    const failed: string[] = []
    for (const id of ids) {
      const ticket = tickets.find((candidate) => candidate.row_id === id)
      if (!ticket) continue
      try {
        await action('edit', { ...change, row_id: id, updated_at: ticket.updated_at })
      } catch (e) {
        failed.push(`${short(id)} (${e instanceof Error ? e.message : 'not saved'})`)
      }
    }
    const done = ids.length - failed.length
    setNotice(`${done} ${done === 1 ? 'ticket' : 'tickets'} changed.${failed.length ? ` Not changed: ${failed.join('; ')}.` : ''}`)
    setBusy(false)
    setReload((n) => n + 1)
  }
  const assignable = !!(session?.capabilities.support || session?.capabilities.assignable)
  const views = [
    ['all', 'All Tickets'],
    ['mine', 'My Requests'],
    // #1492: anyone work can be assigned to (support or the assignees setting) sees what is assigned to them.
    ...(assignable ? [['assigned', 'Assigned To Me'], ['unassigned', 'Unassigned']] : []),
    // #1553: what waits on a requester, and what is past a target.
    ...(assignable ? [['waiting', 'Waiting On Requester'], ['overdue', 'Overdue']] : []),
    // #1569: where the open work sits, person by person.
    ...(session?.capabilities.support ? [['team', 'Team Queues']] : []),
  ] as const
  const viewName = views.find(([key]) => key === view)?.[1] ?? 'All Tickets'
  const typeCounts = new Map<string, number>()
  for (const ticket of everything)
    if (inView(ticket, view) && !isDone(ticket))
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
    if (state && state !== OPEN && state !== DONE && !stateOptions.includes(state)) setState(OPEN)
  }, [kind])
  // Who holds the tickets of this view and state, for the Assigned to filter: the most loaded first.
  const holders = new Map<string, number>()
  for (const ticket of everything)
    if (inView(ticket, view) && inState(ticket)) holders.set(ticket.assigned_to ?? 'none', (holders.get(ticket.assigned_to ?? 'none') ?? 0) + 1)
  const holderOptions = [...holders.entries()].filter(([id]) => id !== 'none')
    .map(([id, count]) => ({ id, count, name: person(id) })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  // The two views that are already one person's (or nobody's) need no such filter.
  const showWho = view !== 'assigned' && view !== 'unassigned' && !team
  useEffect(() => { if (!showWho) setWho('') }, [showWho])
  // #1535: j and k walk the list, / goes to search, c starts a ticket; never while typing or with a form open.
  const searchBox = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || typing(event) || create || busy) return
      if (document.querySelector('dialog[open]')) return
      if ((event.key === 'j' || event.key === 'k') && !table && !team) {
        const at = visible.findIndex((ticket) => ticket.row_id === selected || ticket.row_id === under[selected])
        const next = visible[at < 0 ? 0 : Math.min(visible.length - 1, Math.max(0, at + (event.key === 'j' ? 1 : -1)))]
        if (!next) return
        event.preventDefault()
        setSelected(next.row_id)
        setKept('')
        setNotice('')
        document.getElementById(`ticket-line-${next.row_id}`)?.scrollIntoView?.({ block: 'nearest' })
      } else if (event.key === '/') {
        event.preventDefault()
        searchBox.current?.focus()
      } else if (event.key === 'c' && session) {
        event.preventDefault()
        setCreate(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [visibleIds, selected, create, busy, session, table, team])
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
    // Team Queues is a page about everyone's tickets, not a list with a count of its own.
    ...(key === 'team' ? {} : { count: everything.filter((ticket) => inView(ticket, key) && !isDone(ticket)).length }),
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
            {!team && <span className="count">{visible.length}</span>}
          </h1>
          {!team && <>
          <input
            type="search"
            aria-label="Search tickets"
            placeholder="Search tickets"
            ref={searchBox}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            aria-label="Filter by state"
            value={state}
            onChange={(e) => setState(e.target.value)}
          >
            <option value={OPEN}>Open work</option>
            <option value={DONE}>Done</option>
            <option value="">All states</option>
            {stateOptions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          {showWho && (
            <select aria-label="Filter by who it is assigned to" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Assigned to anyone</option>
              <option value="none">Unassigned ({holders.get('none') ?? 0})</option>
              {/* A person picked and since cleared of open work stays in the list, so the filter never shows a blank. */}
              {who && who !== 'none' && !holders.has(who) && <option value={who}>{person(who)} (0)</option>}
              {holderOptions.map(({ id, name, count }) => (
                <option key={id} value={id}>{name} ({count})</option>
              ))}
            </select>
          )}
          {/* A table sorts by its headings. */}
          {!table && (
            <select aria-label="Sort tickets" value={sort} onChange={(e) => setSort(e.target.value)}>
              {Object.entries(SORTS).map(([key, [label]]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          )}
          <span className="segmented layout-switch" role="group" aria-label="Layout">
            {(['split', 'table'] as const).map((name) => (
              <button key={name} type="button" className={layout === name ? 'active' : ''} aria-pressed={layout === name} onClick={() => chooseLayout(name)}>
                {name === 'split' ? 'Split' : 'Table'}
              </button>
            ))}
          </span>
          </>}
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
        {team ? (
          <section className="team-page">
            <TeamQueues tickets={everything} openQueue={(holder) => { setWho(holder); setState(OPEN); window.location.hash = listAddress('all', '') }} />
          </section>
        ) : table && !selected ? (
          <section className="table-page" aria-busy={loading}>
            {loading && !visible.length && <div className="loading" role="status">Loading queue…</div>}
            {!loading && !visible.length ? (
              <div className="empty">
                <h3>{search || kind || who || state !== OPEN ? 'No matching tickets' : EMPTY[view]?.[0] ?? EMPTY.all[0]}</h3>
                <p>{search || kind || who || state !== OPEN ? 'Try another search, state, person or type.' : EMPTY[view]?.[1] ?? EMPTY.all[1]}</p>
              </div>
            ) : session && visible.length > 0 && (
              <QueueTable tickets={sorted(visible, tableSort)} session={session} sort={tableSort} setSort={setTableSort} busy={busy} bulk={bulk}
                open={(id) => { if (!busy) { setSelected(id); setKept(''); setNotice('') } }} />
            )}
          </section>
        ) : (
        <section className={`split phone-${phone}${table ? ' opened' : ''}`}>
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
                <h3>{search || kind || who || state !== OPEN ? 'No matching tickets' : EMPTY[view]?.[0] ?? EMPTY.all[0]}</h3>
                <p>{search || kind || who || state !== OPEN ? 'Try another search, state, person or type.' : EMPTY[view]?.[1] ?? EMPTY.all[1]}</p>
              </div>
            )}
            {visible.map((ticket) => (
              <button
                key={ticket.row_id}
                id={`ticket-line-${ticket.row_id}`}
                className={`ticket${selected === ticket.row_id || under[selected] === ticket.row_id ? ' selected' : ''}${isDone(ticket) ? ' done' : ''}`}
                aria-pressed={selected === ticket.row_id || under[selected] === ticket.row_id}
                onClick={() => {
                  if (!busy) {
                    setSelected(ticket.row_id)
                    setKept('')
                    setPhone('ticket')
                    setNotice('')
                  }
                }}
              >
                {/* #1233 (UX spec 1): the summary leads, its state at the right; then ID · type. */}
                <span className="ticket-top">
                  <span className="ticket-title" title={ticket.title}>{ticket.title}</span>
                  <StatePill ticket={ticket} />
                </span>
                <span className="ticket-meta">
                  {[short(ticket.row_id), kindLabel(ticket.kind),
                    // #1397: a parent counts its sub-tickets; a sub-ticket a search found names its parent.
                    ...(ticket.sub_tickets ? [`${ticket.sub_tickets.count} ${ticket.sub_tickets.count === 1 ? 'sub-ticket' : 'sub-tickets'}, ${ticket.sub_tickets.open} open`] : []),
                    ...(ticket.parent_ticket ? [`under ${short(ticket.parent_ticket)}`] : [])]
                    .map((part, i) => <span key={i}>{i > 0 && ' · '}<span className="meta-part">{part}</span></span>)}
                </span>
                {/* #1553: what sets this ticket apart in the queue: a raised priority, a wait, a missed target. */}
                {(() => {
                  const flags = [
                    ...(ticket.priority === 'Urgent' || ticket.priority === 'High' ? [[`priority-${ticket.priority.toLowerCase()}`, ticket.priority] as const] : []),
                    ...(overdue(ticket) ? [['late', 'Overdue'] as const] : []),
                    ...(waiting(ticket) ? [['waiting', waiting(ticket)] as const] : []),
                  ]
                  return flags.length > 0 && (
                    <span className="ticket-flags">
                      {flags.map(([kind, words]) => <span key={kind} className={`flag flag-${kind}`}>{words}</span>)}
                    </span>
                  )
                })()}
                {/* #1535: who raised it, who has it, and how long ago it was raised. The line is the ticket's
                    own button, so the names are its words; the ticket page links each person. */}
                <span className="ticket-people">
                  <span className="ticket-hands">
                    <span className="meta-part">{person(ticket.owner)}</span>
                    <span aria-hidden="true"> → </span><span className="visually-hidden"> to </span>
                    <span className={ticket.assigned_to ? 'meta-part' : 'meta-part unassigned'}>{ticket.assigned_to ? person(ticket.assigned_to) : 'Unassigned'}</span>
                  </span>
                  {ticket.created_at && <span className="ticket-age" title={time(ticket.created_at)}>Raised {ago(ticket.created_at, false)}</span>}
                </span>
              </button>
            ))}
            {visible.length > 1 && (
              <p className="list-hint" aria-label="Keyboard shortcuts">
                <kbd>J</kbd> <kbd>K</kbd> next and previous · <kbd>/</kbd> search · <kbd>C</kbd> new ticket
              </p>
            )}
          </div>
          <article className="detail" aria-busy={detailLoading || busy}>
            <button type="button" className="link-button back-to-list" onClick={() => setPhone('list')}>← All tickets</button>
            {table && <button type="button" className="link-button back-to-table" onClick={() => { setSelected(''); setNotice('') }}>← Back to {viewName}</button>}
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
        )}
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
