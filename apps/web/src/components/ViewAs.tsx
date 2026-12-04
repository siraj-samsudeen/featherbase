// #1222: View as in the shared top bar. A View As Tester picks a person and
// every page shows what that person sees; the server keeps the state. While
// viewing, the page is marked (VIEWING_AS_ATTRIBUTE) so an app hides what
// would change something. Starting, switching and exiting reload the page, so
// nothing read as one person is ever shown as another.
//
// Two ways in to the same picker (owner, 17-Nov-2026: C and B): a "View as"
// button on the bar opens it as a dropdown, and Ctrl/⌘+Shift+K opens it as a
// window in the middle of the page. Dash's "What a person sees" offers a third
// (E), which starts View as directly.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ApiError, api, getSessionUser } from '../lib/api'
import { setViewedPerson, viewedPerson } from '../lib/viewing-as'
import { ActSessionChanges, ExitActAs, actSessionQuery, countOf, namesOf, EarlierActSessions } from './ActAs'
import { Card, EmptyState, Eye, History, Search, Clock, UserRoundSearch, RecordLink, buttonClasses, cardClasses, iconButtonClasses, inputClasses, raisedClasses, TOP_LAYER_COVER, useTopLayer, useTopLayerCover } from '@featherbase/shop-floor'

export interface ViewAsPerson {
  person: string
  name: string
  code?: string | null
  jobs?: string[]
}
export interface ViewAsState {
  may: boolean
  /** #1469: what the one button offers this person: acting as someone, or only viewing as them. */
  mode?: 'act' | 'view'
  viewing?: (ViewAsPerson & {
    expires_at: string
    /** #1469: acting: what the tester changes is saved as this person's. With who the tester is, the session and how many rows it has changed. */
    acting?: boolean
    tester_name?: string
    session?: string
    changes?: number
  }) | null
  recent?: ViewAsPerson[]
  frequent?: ViewAsPerson[]
  minutes?: number
  /** Whether the tester may open a person's record: the names link to it, else stay plain text. */
  person_link?: boolean
}

/** On the document's root while viewing, for an app's own page to hide what would change something. */
export const VIEWING_AS_ATTRIBUTE = 'data-featherbase-viewing-as'
/** #1469: on the document's root while acting instead: an app's page keeps what the person could change. */
export const ACTING_AS_ATTRIBUTE = 'data-featherbase-acting-as'

/** #1469: the one button's words: "Act as" for someone who may act, "View as" for someone who may only view. */
export const wordFor = (state: Pick<ViewAsState, 'mode'>) => (state.mode === 'act' ? 'Act as' : 'View as')

/** Whether this person may view as someone, whom they view now, and their Recent and Frequently used. */
export function useViewAs() {
  return useQuery({
    queryKey: ['view-as'],
    queryFn: () => api.get<ViewAsState>('/api/view_as'),
    enabled: Boolean(getSessionUser()),
    staleTime: 30_000,
    // Asked again now and then and on return to the tab: View as can end on the server.
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  })
}

/** Reloads the page when whom it shows changes under it (View as ended, or switched in another tab). */
function useReloadOnChange(state: ViewAsState | undefined, error: unknown) {
  const shown = useRef<string | null | undefined>(undefined)
  useEffect(() => {
    if (error instanceof ApiError && error.status === 409) { window.location.reload(); return }
    if (!state) return
    const now = state.may ? state.viewing?.person ?? null : null
    // Whom this browser thinks it views as went stale (View as ended or switched while this tab was
    // away): correct it and redraw, so every "me" on the page is the right person.
    if ((viewedPerson()?.row_id ?? null) !== now) {
      setViewedPerson(now && state.viewing ? { row_id: now, full_name: state.viewing.name } : null)
      window.location.reload()
      return
    }
    if (shown.current !== undefined && shown.current !== now) window.location.reload()
    shown.current = now
  }, [state, error])
}

/** "KL-1234 · Team Leader · Lakeside", and how many more jobs. */
export function identityLine(person: ViewAsPerson): string {
  const jobs = person.jobs ?? []
  // #1216's words for someone with no staff record.
  return [person.code, jobs[0], jobs.length > 1 ? `+${jobs.length - 1} more` : null].filter(Boolean).join(' · ') || 'Not on the staff list'
}

/** Other tabs on this sign-in are told, and reload too, so no page mixes two people. */
const CHANGED_KEY = 'featherbase.view-as.changed'
if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => { if (event.key === CHANGED_KEY) window.location.reload() })

async function changeView(path: string, body: unknown, onError: (message: string) => void, viewing: ViewAsPerson | null) {
  try {
    await api.post(path, body)
    setViewedPerson(viewing && { row_id: viewing.person, full_name: viewing.name })
    try { window.localStorage.setItem(CHANGED_KEY, String(Date.now())) } catch { /* private window: this tab only */ }
    window.location.reload()
  } catch (error) {
    onError(error instanceof ApiError ? error.message : 'Could not change the view. Try again.')
  }
}

/** One person: their record (a link when the tester may open it, #1227) and the button that views as them. */
function PersonRow({ person, onPick, word }: { person: ViewAsPerson; onPick: (person: ViewAsPerson) => void; word: string }) {
  return (
    <div className="flex items-center gap-2 rounded-control px-2 py-1.5 hover:bg-action-tint" data-testid="view-as-person">
      {/* In a picker the row's action wins: the name views as this person, it does not open their record. */}
      <button type="button" onClick={() => onPick(person)} data-testid="view-as-pick-name" className="min-w-0 flex-1 truncate text-left text-sm">
        <RecordLink table="Person" rowId={person.person} name={person.name} detail={identityLine(person)} layout="two-lines" canOpen={false} />
      </button>
      <button type="button" onClick={() => onPick(person)} aria-label={`${word} ${person.name}`} data-testid="view-as-pick"
        className={buttonClasses({ variant: 'secondary', className: 'shrink-0 px-2 text-xs max-sm:min-h-11' })}>{word}</button>
    </div>
  )
}

function Section({ title, icon, people, onPick, testid, word }: { title: string; icon: ReactNode; people: ViewAsPerson[]; onPick: (p: ViewAsPerson) => void; testid: string; word: string }) {
  if (!people.length) return null
  return (
    <div data-testid={testid}>
      <h3 className="flex items-center gap-1.5 px-2 pb-0.5 pt-2 text-xs font-medium text-ink-subtle">{icon}{title}</h3>
      {people.map((person) => <PersonRow key={person.person} person={person} onPick={onPick} word={word} />)}
    </div>
  )
}

/** The picker itself: search by name, employee code, or job and store, then Recent and Frequently used. */
export function ViewAsPicker({ state, autoFocus = false }: {
  state: ViewAsState
  autoFocus?: boolean
}) {
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed.trim()), 200)
    return () => clearTimeout(timer)
  }, [typed])
  const found = useQuery({
    queryKey: ['view-as-people', query],
    queryFn: () => api.get<ViewAsPerson[]>(`/api/view_as/people?q=${encodeURIComponent(query)}`),
    enabled: query.length >= 2,
  })
  // #1469: from inside a session, the picker is Switch: the server moves an acting session on only when told so.
  const pick = (person: ViewAsPerson) => void changeView('/api/view_as/start', { person: person.person, ...(state.viewing ? { switch: true } : {}) }, setError, person)
  const viewing = state.viewing?.person
  const word = wordFor(state)
  const acts = state.mode === 'act'
  const cap = 5
  const recent = (state.recent ?? []).filter((p) => p.person !== viewing).slice(0, cap)
  // Like Featherbase's sidebar, someone can be both recent and frequent.
  const frequent = (state.frequent ?? []).filter((p) => p.person !== viewing).slice(0, cap)
  return (
    <div className="flex flex-col gap-1" data-testid="view-as-picker">
      <label htmlFor={inputId} className="sr-only">Find a person to {word.toLowerCase()}</label>
      <div className="relative">
        <Search aria-hidden size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-subtle" />
        <input
          id={inputId}
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus={autoFocus}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && found.data?.[0]) pick(found.data[0]) }}
          placeholder="Name, code, or job and store"
          data-testid="view-as-search"
          className={inputClasses('w-full pl-8')}
        />
      </div>
      {error && <p role="alert" className="px-2 text-xs text-negative" data-testid="view-as-error">{error}</p>}
      <div className="max-h-[min(55vh,24rem)] overflow-y-auto">
        {query.length >= 2 ? (
          found.isPending ? <p className="px-2 py-2 text-xs text-ink-subtle">Looking…</p>
            : found.data && found.data.length > 0 ? (
              <div data-testid="view-as-results">
                {found.data.map((person) => <PersonRow key={person.person} person={person} onPick={pick} word={word} />)}
              </div>
            ) : <p className="px-2 py-2 text-xs text-ink-subtle" data-testid="view-as-none">No one found. Try a name, an employee code, or a job and a store, like “Team Leader Lakeside”.</p>
        ) : (
          <>
            <Section title="Recent" icon={<History aria-hidden size={12} />} people={recent} onPick={pick} testid="view-as-recent" word={word} />
            <Section title="Frequently used" icon={<Clock aria-hidden size={12} />} people={frequent} onPick={pick} testid="view-as-frequent" word={word} />
            {!recent.length && !frequent.length && (
              <p className="px-2 py-2 text-xs text-ink-subtle">You haven’t {acts ? 'acted' : 'viewed'} as anyone yet. Search by name, employee code, or job and store.</p>
            )}
          </>
        )}
      </div>
      <p className="mt-1 border-t border-border px-2 pt-2 text-xs text-ink-subtle" data-testid="view-as-terms">
        {acts ? 'What you change is saved as theirs, and marked with your name.' : 'For looking only: you see what they see.'} Ends after {state.minutes ?? 60} minutes.
      </p>
    </div>
  )
}

/** Closes on a click outside (by the event's path: the bar is in a shadow root) or Escape. */
function useDismiss(open: boolean, close: () => void, inside: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (inside.current && !e.composedPath().includes(inside.current)) close() }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open, close, inside])
}

/** An account page that is only ever the signed-in person's own, while viewing as someone else. */
export function NotWhileViewing({ what }: { what: string }) {
  return (
    <Card className="p-4" data-testid="not-while-viewing">
      <EmptyState icon={Eye} title={`${what} are not shown while viewing as someone`}
        body="They belong to the account that signed in, so they are never shown as someone else’s. Exit View as to see your own." />
    </Card>
  )
}

/** The banner while viewing: who, for viewing only, Switch and Exit. */
export function ViewAsBanner() {
  const { data, error: stateError } = useViewAs()
  useReloadOnChange(data, stateError)
  const [switching, setSwitching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const wrapper = useRef<HTMLDivElement>(null)
  useDismiss(switching, () => setSwitching(false), wrapper)
  const viewing = data?.may ? data.viewing : null
  const acting = Boolean(viewing?.acting)
  const [panel, setPanel] = useState<'changes' | 'exit' | null>(null)
  // The page is marked while viewing, so an app's own page hides what would change something;
  // while acting (#1469) it is marked as that instead, and the app keeps what the person could change.
  useEffect(() => {
    const root = document.documentElement
    root.toggleAttribute(VIEWING_AS_ATTRIBUTE, Boolean(viewing) && !acting)
    root.toggleAttribute(ACTING_AS_ATTRIBUTE, acting)
  }, [viewing, acting])
  // When its time is up the server reads as the tester again: reload, so nothing on the page mixes the two.
  const endsAt = viewing?.expires_at
  useEffect(() => {
    if (!endsAt) return
    const timer = setTimeout(() => window.location.reload(), Math.max(0, Math.min(Date.parse(endsAt) - Date.now() + 1000, 2 ** 31 - 1)))
    return () => clearTimeout(timer)
  }, [endsAt])
  if (!data || !viewing) return null
  const line = identityLine(viewing)
  const made = viewing.changes ?? 0
  const exit = () => void changeView('/api/view_as/exit', {}, setError, null)
  return (
    <div ref={wrapper} role="status" data-testid="view-as-banner" className="relative z-30 shrink-0 bg-ink px-3 py-1.5 text-surface">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Eye aria-hidden size={16} className="shrink-0" />
        <p className="min-w-0 flex-1 text-sm">
          {acting ? 'Acting as' : 'Viewing as'} <strong data-testid="view-as-name"><RecordLink table="Person" rowId={viewing.person} name={viewing.name} canOpen={Boolean(data.person_link)} className="text-surface" /></strong>
          {line && <span className="opacity-80"> · {line}</span>}
          {acting
            ? <span className="ml-2 opacity-90" data-testid="acting-terms">What you change is saved as theirs · you are {viewing.tester_name}</span>
            : <span className="ml-2 inline-block rounded-full bg-caution px-2 py-0.5 align-middle text-xs font-semibold uppercase tracking-wide text-surface">For viewing only</span>}
        </p>
        <div className="flex shrink-0 items-center gap-2">
          {acting && viewing.session && (
            <button type="button" onClick={() => setPanel(panel === 'changes' ? null : 'changes')} aria-expanded={panel === 'changes'} data-testid="acting-changes"
              className="rounded-control px-2 py-1 text-sm underline-offset-2 hover:underline max-sm:min-h-11">{countOf(made)}</button>
          )}
          <button type="button" onClick={() => setSwitching((s) => !s)} aria-expanded={switching} data-testid="view-as-switch"
            className="rounded-control border border-surface/40 px-3 py-1 text-sm font-medium hover:bg-surface/10 max-sm:min-h-11">{acting ? 'Switch person' : 'Switch'}</button>
          <button type="button" onClick={() => (acting && made > 0 ? setPanel('exit') : exit())} data-testid="view-as-exit"
            className="rounded-control bg-surface px-3 py-1 text-sm font-semibold text-ink hover:opacity-90 max-sm:min-h-11">Exit</button>
        </div>
      </div>
      {error && <p role="alert" className="mt-1 text-xs">{error}</p>}
      {switching && (
        <div className={raisedClasses('absolute right-2 top-full z-40 mt-1 w-[min(26rem,calc(100vw-1rem))] p-2 text-ink')} data-testid="view-as-switch-panel">
          <ViewAsPicker state={data} autoFocus />
        </div>
      )}
      {panel === 'changes' && viewing.session && (
        <div className={raisedClasses('absolute right-2 top-full z-40 mt-1 flex max-h-[75vh] w-[min(34rem,calc(100vw-1rem))] flex-col gap-3 overflow-auto p-3 text-ink')} data-testid="acting-changes-panel">
          <ActSessionChanges session={viewing.session} />
          {/* #1508: a change made before an Exit is in an earlier session */}
          <EarlierActSessions current={viewing.session} />
        </div>
      )}
      {/* In the banner's own tree, so on an app's page it keeps the bar's styles; it lifts itself over the page. */}
      {panel === 'exit' && viewing.session && (
        <ActSessionExit session={viewing.session} changes={made} onExit={exit} onClose={() => setPanel(null)} />
      )}
    </div>
  )
}

/** The Exit question, once the session's people are known. */
function ActSessionExit({ session: current, changes: made, onExit, onClose }: { session: string; changes: number; onExit: () => void; onClose: () => void }) {
  // As the dialog opened: Undo from it moves the running session on, and the dialog stays on the one undone.
  const [session] = useState(current)
  const [changes] = useState(made)
  const found = useQuery(actSessionQuery(session))
  return <ExitActAs session={session} changes={changes} people={namesOf(found.data?.people ?? [])} onExit={onExit} onClose={onClose} />
}

/** B: the picker as a window in the middle of the page. In the top layer, so the sidebar holding the
 *  button does not hold it to its width, and on an app's page it stays in the bar's styled shadow root. */
function PickerWindow({ panel, word, state }: { panel: React.RefObject<HTMLDivElement | null>; word: string; state: ViewAsState }) {
  const cover = useRef<HTMLDivElement>(null)
  useTopLayerCover(cover)
  return (
    <div ref={cover} className={`${TOP_LAYER_COVER} z-50 flex items-start justify-center bg-scrim/40 px-2 pt-[12vh]`} data-testid="view-as-palette">
      <div ref={panel} role="dialog" aria-modal="true" aria-label={word} className={cardClasses('w-[min(36rem,100%)] p-3')}>
        <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink"><UserRoundSearch aria-hidden size={16} />{word} someone</h2>
        <ViewAsPicker state={state} autoFocus />
      </div>
    </div>
  )
}

/**
 * C: a "View as" button on the bar opens the picker under it. B: Ctrl/⌘+Shift+K opens the same
 * picker as a window in the middle of the page. Only someone who may view as anyone sees either.
 */
export function ViewAsButton({ compact, place = 'bar' }: {
  compact: boolean
  /** #1253: beside the bell at the sidebar's top (an icon, its list opening
   *  over the page), or in the rail; the top bar's form elsewhere. */
  place?: 'bar' | 'sidebar' | 'rail'
}) {
  const { data } = useViewAs()
  const [open, setOpen] = useState<'dropdown' | 'window' | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  useDismiss(open !== null, () => setOpen(null), panel)
  // Above the page, an app's panels and iframes included (a Dive report covered it, 20-Nov-2026).
  const button = useRef<HTMLButtonElement>(null)
  const dropdown = useRef<HTMLDivElement>(null)
  useTopLayer(open === 'dropdown', dropdown, button, place === 'bar' ? 'below-end' : 'below-start')
  const may = Boolean(data?.may)
  const word = data ? wordFor(data) : 'View as'
  useEffect(() => {
    if (!may) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen('window') }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [may])
  if (!may || !data) return null
  return (
    <div className="relative" ref={open === 'dropdown' ? panel : undefined}>
      {/* While viewing, the banner's Switch and Exit take its place; Ctrl+Shift+K still opens the picker. */}
      {!data.viewing && <button ref={button} type="button" onClick={() => setOpen(open === 'dropdown' ? null : 'dropdown')} aria-expanded={open === 'dropdown'} data-testid="view-as-button"
        aria-label={place === 'bar' && !compact ? undefined : `${word} someone`}
        title={`${word} someone (Ctrl+Shift+K)`}
        className={place === 'bar'
          ? buttonClasses({ variant: 'secondary', className: compact ? 'size-control px-0' : 'gap-1.5' })
          : iconButtonClasses(place === 'rail' ? 'size-10 text-ink-muted hover:bg-border/50 hover:text-ink' : 'size-8 text-ink-muted hover:bg-border/50 hover:text-ink')}>
        <UserRoundSearch aria-hidden size={place === 'rail' ? 18 : 16} />{place === 'bar' && !compact && <span>{word}</span>}
      </button>}
      {open === 'dropdown' && (
        <div ref={dropdown} className={raisedClasses(`absolute ${place === 'bar' ? 'right-0' : 'left-0'} top-full z-40 mt-1 w-[min(26rem,calc(100vw-1rem))] p-2`)} role="dialog" aria-label={word} data-testid="view-as-dropdown">
          <ViewAsPicker state={data} autoFocus />
        </div>
      )}
      {open === 'window' && <PickerWindow panel={panel} word={word} state={data} />}
    </div>
  )
}
