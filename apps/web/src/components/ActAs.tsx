// #1469: Act as, beside View as (ViewAs.tsx). A change a tester makes while acting as someone is
// the person's, marked with the tester: "<person> · by <tester>, acting as" wherever a row says
// who created or changed it (ActingBy). A session's changes are listed, each row a link, and can
// be undone together (ActSessionChanges), from the bar, at Exit and from the session's Access Log rows.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError, api } from '../lib/api'
import { PrincipalLink, usePrincipalNameState } from '../lib/people'
import { useCapabilities } from '../lib/session'
import { useChangeFormat } from '../lib/change-format'
import { ACCOUNT_ACT_AS_SESSIONS_PATH } from 'shared'
import { ActingBy as SharedActingBy, Notice, RecordLink, TOP_LAYER_COVER, buttonClasses, cardClasses, fmtCount, fmtInstant, useTopLayerCover } from '@featherbase/shop-floor'

/** Who really made a change that reads as someone else's. Names come with it where the server sends them. */
export interface ActingMark {
  tester: string
  tester_name?: string
  person: string
  person_name?: string
}

/**
 * The mark after a person's name: " · by <tester> (acting)" (#1496: the shared kit's ActingBy, the same words
 * every app shows). When the name beside it is not the person acted as (a change the system made in another's
 * name during the request), it reads "(acting as <person>)".
 */
export function ActingBy({ mark, beside }: { mark?: ActingMark | null; beside?: string | null }) {
  const caps = useCapabilities()
  // A mark from a Version carries ids only; their names are looked up, as any actor's.
  const testerName = usePrincipalNameState(mark && !mark.tester_name ? mark.tester : null).name
  const personName = usePrincipalNameState(mark && !mark.person_name ? mark.person : null).name
  if (!mark) return null
  const canOpen = Boolean(caps && (caps.manage || caps.tables.includes('Person')))
  const person = { id: mark.person, name: mark.person_name ?? personName ?? 'Unknown person', can_open: canOpen }
  return <SharedActingBy tester={{ id: mark.tester, name: mark.tester_name ?? testerName ?? 'Unknown person', can_open: canOpen }} person={person.name}
    actedAs={beside != null && beside !== mark.person ? person : undefined} />
}

export type ActingMarks = Record<string, { created?: ActingMark; updated?: ActingMark; retired?: ActingMark }>

/** For the rows shown: which were created, or last changed, by a tester acting as the person named. */
export function useActingMarks(table: string, rows: string[], enabled = true, stamp?: unknown) {
  const ids = [...new Set(rows)].sort()
  return useQuery({
    queryKey: ['acting-marks', table, ids, stamp ?? null],
    queryFn: () => api.post<ActingMarks>('/api/acting_marks', { table, rows: ids }),
    enabled: enabled && ids.length > 0,
    staleTime: 30_000,
  }).data
}

/** A list's marks, for the cells that show who created or changed each row. */
export const ActingMarksContext = createContext<ActingMarks | undefined>(undefined)
export function useRowActingMark(row: string, column: string): ActingMark | undefined {
  const marks = useContext(ActingMarksContext)?.[row]
  return column === 'created_by' ? marks?.created : column === 'updated_by' ? marks?.updated : column === 'retired_by' ? marks?.retired : undefined
}

export interface ActSessionChange {
  id: number
  table: string
  row: string
  title: string
  kind: 'created' | 'changed' | 'deleted'
  person: string
  person_name: string
  at: string
  changed: [string, unknown, unknown][]
  can_open: boolean
  undone: boolean
  skipped: string | null
}
export interface ActSession {
  session: string
  tester: string
  tester_name: string
  started_at: string
  ended_at: string | null
  undone_at: string | null
  undone_by_name: string | null
  people: string[]
  changes: ActSessionChange[]
}
interface Undone { retired: number; restored: number; skipped: { table: string; row: string; title: string; reason: string }[]; already_undone: boolean }

export const actSessionQuery = (session: string) => ({
  queryKey: ['act-session', session],
  queryFn: () => api.get<ActSession>(`/api/view_as/sessions/${encodeURIComponent(session)}`),
})

/** #1508: one of the tester's own Act as sessions, as GET /api/view_as/sessions lists them. */
export interface MyActSession { id: string; started_at: string | null; ended_at: string | null; undone_at: string | null; changes: number; people: string[] }

/**
 * #1508: the tester's own Act as sessions, newest first: today's (`all` false) or every one. Each opens to its
 * changes, each a link, and its own Undo (ActSessionChanges), so a change made before an Exit can still be found
 * and undone. A session that changed nothing is left out; so is `current`, which is shown above.
 */
export function ActSessionsList({ all, current }: { all: boolean; current?: string | null }) {
  const found = useQuery({
    queryKey: ['act-sessions', all],
    queryFn: () => api.get<{ sessions: MyActSession[] }>(`/api/view_as/sessions${all ? '?all=1' : ''}`),
  })
  const shown = (found.data?.sessions ?? []).filter((s) => s.id !== current && s.changes > 0)
  if (found.isError) return <p role="alert" className="text-sm text-negative">Your sessions could not be read.</p>
  if (!found.data) return <p className="text-sm text-ink-subtle">Loading…</p>
  if (!shown.length) return <p className="m-0 text-sm text-ink-subtle" data-testid="act-sessions-none">{all ? 'None of your sessions changed anything.' : 'None today changed anything.'}</p>
  return <div className="flex flex-col gap-2" data-testid="act-sessions-list">{shown.map((s) => <OneActSession key={s.id} session={s} />)}</div>
}

/** The Act as pop-up's part (#1508): today's earlier sessions, and the page with all of them. */
export function EarlierActSessions({ current }: { current?: string | null }) {
  return (
    <section data-testid="earlier-act-sessions" className="flex flex-col gap-2 border-t border-border pt-2">
      <h2 className="m-0 text-sm font-semibold text-ink">Earlier today</h2>
      <ActSessionsList all={false} current={current} />
      <div>
        <a href={ACCOUNT_ACT_AS_SESSIONS_PATH} data-testid="all-act-sessions"
          className="rounded-control text-sm text-action underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus">Your earlier sessions</a>
      </div>
    </section>
  )
}

/** One session: when it ran, whom the tester acted as, how many changes; opens to them and its Undo. */
function OneActSession({ session }: { session: MyActSession }) {
  const [open, setOpen] = useState(false)
  const when = session.started_at ? `${fmtInstant(session.started_at)}${session.ended_at ? ` – ${fmtInstant(session.ended_at)}` : ''}` : 'Earlier'
  return (
    <div data-testid="act-session-item" className="flex flex-col gap-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="text-left text-sm text-ink hover:underline">
        {when} · acting as {namesOf(session.people)} · {countOf(session.changes)}{session.undone_at ? ' · undone' : ''}
      </button>
      {open && <div className="pl-3"><ActSessionChanges session={session.id} /></div>}
    </div>
  )
}

/** "Meena Leader and Arun Manager". */
export const namesOf = (people: string[]) => people.length > 1 ? `${people.slice(0, -1).join(', ')} and ${people.at(-1)}` : people[0] ?? 'someone'
export const countOf = (n: number) => `${n} change${n === 1 ? '' : 's'}`

const KIND: Record<ActSessionChange['kind'], string> = { created: 'created', changed: 'changed', deleted: 'deleted' }

function ChangeLine({ change }: { change: ActSessionChange }) {
  const format = useChangeFormat(change.table, '—')
  return (
    <li className="border-t border-border py-2 text-sm first:border-t-0" data-testid="act-change">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-xs text-ink-subtle">{change.table}</span>
        <RecordLink table={change.table} rowId={change.row} name={change.title} canOpen={change.can_open} />
        <span className="text-ink-muted">{KIND[change.kind]} as <span className="font-medium text-ink"><PrincipalLink id={change.person} name={change.person_name} /></span></span>
        <span className="whitespace-nowrap text-xs text-ink-subtle">{fmtInstant(change.at)}</span>
        {change.undone && <span className="text-xs font-medium text-positive" data-testid="act-change-undone">Undone</span>}
      </div>
      {change.changed.length > 0 && (
        <ul className="mt-0.5 text-xs text-ink-muted">
          {change.changed.map(([field, before, after]) => (
            <li key={field} className="[overflow-wrap:anywhere]"><span className="font-medium text-ink">{field === 'submission_status' ? 'Status' : format.label(field)}</span>: {format.value(field, before)} → {format.value(field, after)}</li>
          ))}
        </ul>
      )}
      {change.skipped && <p className="mt-0.5 text-xs text-caution" data-testid="act-change-skipped">Not undone. {change.skipped}</p>}
    </li>
  )
}

/** What Undo did: how many rows it retired (made in the session) and put back, and each it left alone with the reason. */
function UndoResult({ result }: { result: Undone }) {
  if (result.already_undone) return <Notice tone="info">This session was already undone.</Notice>
  return (
    <Notice tone={result.skipped.length ? 'caution' : 'positive'}>
      <span data-testid="act-undo-result">
        {`${fmtCount(result.retired)} retired · ${fmtCount(result.restored)} put back.`}
        {result.skipped.length > 0 && ` ${result.skipped.length} ${result.skipped.length === 1 ? 'was' : 'were'} left as ${result.skipped.length === 1 ? 'it is' : 'they are'}, shown below with the reason.`}
      </span>
    </Notice>
  )
}

/** What Undo cannot take back, said before it runs. */
export const UNDO_LIMITS = 'Undo puts each row back as it was before the session, and retires each row the session made. It cannot take back notifications and emails already sent, or anything that left Featherbase. A row someone changed since is left as it is.'

/**
 * One Act as session: every row it changed, in order, each a link with what changed; and Undo,
 * for the tester of the session or a System Manager.
 */
export function ActSessionChanges({ session: given, heading, onUndone, undoNow = false }: {
  session: string
  heading?: ReactNode
  onUndone?: () => void
  /** Undo as soon as it is shown: the tester chose Undo all at Exit, having read what Undo cannot take back. */
  undoNow?: boolean
}) {
  // The session it was opened on: Undo moves a running session on to a new one, and this still shows the one undone.
  const [session] = useState(given)
  const queryClient = useQueryClient()
  const found = useQuery(actSessionQuery(session))
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Undone | null>(null)
  const [error, setError] = useState<string | null>(null)
  async function undo() {
    setBusy(true)
    setError(null)
    try {
      setResult(await api.post<Undone>(`/api/view_as/sessions/${encodeURIComponent(session)}/undo`, {}))
      onUndone?.()
      await queryClient.invalidateQueries()
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Undo did not run. Nothing was changed.')
    } finally { setBusy(false) }
  }
  const started = useRef(false)
  useEffect(() => {
    if (!undoNow || started.current) return
    started.current = true
    void undo()
  })
  if (found.isError) return <p role="alert" className="text-sm text-negative" data-testid="act-session-error">{found.error instanceof ApiError ? found.error.message : 'The session could not be read.'}</p>
  if (!found.data) return <p className="text-sm text-ink-subtle">Loading…</p>
  const data = found.data
  return (
    <section data-testid="act-session" className="flex flex-col gap-2">
      {heading ?? (
        <h2 className="m-0 text-sm font-semibold text-ink">
          {countOf(data.changes.length)} by <PrincipalLink id={data.tester} name={data.tester_name} />, acting as {namesOf(data.people)}
        </h2>
      )}
      {data.undone_at && <p className="m-0 text-xs text-ink-muted" data-testid="act-session-undone">Undone by {data.undone_by_name} · {fmtInstant(data.undone_at)}</p>}
      {result && <UndoResult result={result} />}
      {error && <p role="alert" className="m-0 text-sm text-negative">{error}</p>}
      {data.changes.length === 0
        ? <p className="m-0 text-sm text-ink-subtle" data-testid="act-session-empty">Nothing was changed in this session.</p>
        : <ol className="m-0 max-h-[min(50vh,22rem)] list-none overflow-y-auto p-0">{data.changes.map((change) => <ChangeLine key={change.id} change={change} />)}</ol>}
      {!data.undone_at && data.changes.length > 0 && !undoNow && (
        <div className="flex flex-col gap-2 border-t border-border pt-2">
          <p className="m-0 text-xs text-ink-muted" data-testid="act-undo-limits">{UNDO_LIMITS}</p>
          <div><button type="button" disabled={busy} onClick={() => void undo()} data-testid="act-undo" className={buttonClasses({ variant: 'secondary', className: 'disabled:opacity-40' })}>{busy ? 'Undoing…' : 'Undo this session'}</button></div>
        </div>
      )}
    </section>
  )
}

/** The session an Access Log row belongs to, from its scope ("session act_…"). */
export const sessionInScope = (scope: unknown) => (typeof scope === 'string' ? /(?:^|; )session (act_[0-9a-f-]+)/.exec(scope)?.[1] ?? null : null)

/** On an Access Log row of an Act as session: what the session changed, and Undo. */
export function AccessLogSession({ values }: { values: Record<string, unknown> }) {
  const session = sessionInScope(values.scope)
  if (!session) return null
  return <div className={cardClasses('mb-4 p-4')} data-testid="access-log-session"><ActSessionChanges session={session} /></div>
}

/** At Exit, when the session changed something: show them, undo them all, or keep them. */
export function ExitActAs({ session, changes, people, onExit, onClose }: { session: string; changes: number; people: string; onExit: () => void; onClose: () => void }) {
  const [step, setStep] = useState<'ask' | 'show' | 'undo'>('ask')
  const [undone, setUndone] = useState(false)
  // Over everything, from wherever it is drawn: on an app's page, inside the bar's shadow root.
  const cover = useRef<HTMLDivElement>(null)
  useTopLayerCover(cover)
  return (
    <div ref={cover} className={`${TOP_LAYER_COVER} z-50 flex items-center justify-center bg-scrim/40 p-4 text-ink`} data-testid="exit-act-as-overlay" onClick={onClose} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="exit-act-as-title" className={cardClasses('w-full max-w-xl p-4')} data-testid="exit-act-as" onClick={(e) => e.stopPropagation()}>
        <h2 id="exit-act-as-title" className="mb-2 text-base font-semibold text-ink">You made {countOf(changes)} as {people}</h2>
        {step === 'ask'
          ? <p className="mb-3 text-sm text-ink-muted" data-testid="exit-act-as-limits">{UNDO_LIMITS}</p>
          : <ActSessionChanges session={session} heading={<></>} undoNow={step === 'undo'} onUndone={() => setUndone(true)} />}
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {step === 'ask' && <button type="button" onClick={() => setStep('show')} className={buttonClasses()} data-testid="exit-show">Show them</button>}
          {step === 'ask' && <button type="button" onClick={() => setStep('undo')} className={buttonClasses()} data-testid="exit-undo">Undo all</button>}
          <button type="button" autoFocus onClick={onExit} className={buttonClasses({ variant: 'primary' })} data-testid="exit-keep">{undone ? 'Exit' : 'Keep them'}</button>
        </div>
      </div>
    </div>
  )
}
