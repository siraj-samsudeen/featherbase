// The View as guard for an app's pages (#1539; agreed for Forecasting in #1497, option C, 02-Dec-2026). While a
// tester views as someone, the server refuses every change ("View as is read-only"). A page still draws what that
// person may do, so the tester sees their page as it is; the first touch of a write control (a click on a button that
// would change something, or focus on a field of a form that would) is stopped before anything opens or is typed, and
// a window says the page is for viewing only. A tester who holds an Act as role is offered to act as the same person.
// One line above the page says the same before anyone tries. The server's refusal stays the safety net.
//
// An app draws <LookOnly /> once, above its pages, and wraps each part whose controls change something in <Writes>.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './Button'
import { cardClasses } from './Card'
import { Notice } from './Notice'
import { TOP_LAYER_COVER, useTopLayerCover } from './TopLayer'

export interface Viewing {
  /** View as is on and only looks: a write control explains instead of working. */
  lookOnly: boolean
  /** The signed-in tester holds an Act as role: they are offered Act as. */
  mayAct: boolean
  /** Whom they view: their Person row and name. */
  person?: string
  name?: string
}

/** What /api/view_as says, as a page reads it. Someone who may not view as anyone is never look-only. */
export function viewingOf(state: unknown): Viewing {
  const s = (state ?? {}) as { may?: unknown; mode?: unknown; viewing?: { acting?: unknown; person?: unknown; name?: unknown } | null }
  if (s.may !== true) return { lookOnly: false, mayAct: false }
  const v = s.viewing
  return { lookOnly: !!v && v.acting !== true, mayAct: s.mode === 'act',
    ...(v && typeof v.person === 'string' ? { person: v.person, name: typeof v.name === 'string' ? v.name : 'this person' } : {}) }
}

let load: Promise<Viewing> | null = null
/** Asked once while the page is open, of the same /api/view_as the bar reads; a failed answer counts as not viewing
 *  (the server still refuses a change made while viewing). */
export const loadViewing = (): Promise<Viewing> => (load ??= fetch('/api/view_as', { credentials: 'same-origin' })
  .then(r => (r.ok ? r.json() : {}))
  .then(viewingOf, () => { load = null; return viewingOf(null) }))

/** For tests: forget the answer, as a new page would. */
export const forgetViewing = () => { load = null }

/** Whether View as only looks, for a page: undefined while it is being read. */
export function useViewing(): Viewing | undefined {
  const [viewing, setViewing] = useState<Viewing | undefined>(undefined)
  useEffect(() => { let gone = false; void loadViewing().then(v => { if (!gone) setViewing(v) }); return () => { gone = true } }, [])
  return viewing
}

/** Act as the person now viewed (the bar's Switch, to the same person): the platform starts acting, and every tab on
 *  this sign-in reloads, as the bar's own picker does. */
export async function actAs(person: string): Promise<void> {
  const r = await fetch('/api/view_as/start', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ person, switch: true }) })
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? 'Could not act as them. Try again.')
  try { window.localStorage.setItem('featherbase.view-as.changed', String(Date.now())) } catch { /* private window: this tab only */ }
  window.location.reload()
}

/** Marks a part of a page whose buttons and fields change something. <Writes> sets it; a lone link may carry it itself. */
export const WRITE_ATTRIBUTE = 'data-writes'
const CONTROL = 'button, a[href], input, textarea, select, [role="button"], [role="checkbox"], [contenteditable="true"]'
const TYPING = 'input, textarea, select, [contenteditable="true"]'

/** Whether a click on `target` would start a change: a control inside a write part (a record's link still opens it). */
export function isWriteControl(target: Element | null): boolean {
  const part = target?.closest(`[${WRITE_ATTRIBUTE}]`)
  const control = target?.closest(CONTROL)
  return !!part && !!control && part.contains(control) && !target!.closest('a[data-record-link]')
}
/** Whether focus on `target` would start typing into a write part. */
export const isWriteField = (target: Element | null): boolean => !!target?.closest(`[${WRITE_ATTRIBUTE}]`) && !!target.closest(TYPING) && isWriteControl(target)

type Act = (person: string) => Promise<void>

/** A part of a page whose buttons and fields change something: while View as only looks, they explain instead. */
export const Writes = ({ children }: { children: ReactNode }) => <div {...{ [WRITE_ATTRIBUTE]: '' }} className="contents">{children}</div>

/** The line above every page, and the guard on its write controls. It reads /api/view_as itself; a story or a test
 *  passes its own `viewing` and `act`. */
export function LookOnly({ viewing: given, act = actAs }: { viewing?: Viewing; act?: Act }) {
  const read = useViewing()
  const viewing = given ?? read
  const [asked, setAsked] = useState(false)
  const look = !!viewing?.lookOnly
  useEffect(() => {
    if (!look) return
    const ask = () => setAsked(true)
    const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); ask() }
    const field = (e: Event) => isWriteField(e.target as Element)
    // capture on the document, before the page's own handlers: a button does nothing, a field takes no focus and no typing
    const onDown = (e: MouseEvent) => { if (field(e)) stop(e) }
    const onClick = (e: MouseEvent) => { if (isWriteControl(e.target as Element)) stop(e) }
    // focus that arrives another way (Tab): moved off once it has landed, as focus can't be refused while it lands
    const onFocus = (e: FocusEvent) => { if (field(e)) { const el = e.target as HTMLElement; setTimeout(() => el.blur()); ask() } }
    const onKey = (e: KeyboardEvent) => { if (e.key !== 'Tab' && e.key !== 'Escape' && field(e)) stop(e) }
    // any text that would still land (paste, autofill, an input method)
    const onInput = (e: Event) => { if (field(e)) stop(e) }
    const listeners: [string, (e: never) => void][] = [['mousedown', onDown], ['click', onClick], ['focusin', onFocus], ['keydown', onKey], ['beforeinput', onInput]]
    for (const [type, f] of listeners) document.addEventListener(type, f as EventListener, true)
    return () => { for (const [type, f] of listeners) document.removeEventListener(type, f as EventListener, true) }
  }, [look])
  if (!viewing || !look) return null
  const name = viewing.name ?? 'this person'
  return (
    <>
      <div data-testid="look-only-line">
        <Notice>Viewing only.{viewing.mayAct && viewing.person && <> To change things as {name}, use{' '}
          <button type="button" className="cursor-pointer text-[13px] font-medium text-action" data-testid="look-only-act-as" onClick={() => setAsked(true)}>Act as</button>.</>}</Notice>
      </div>
      {asked && <ViewingOnlyWindow viewing={viewing} name={name} act={act} onClose={() => setAsked(false)} />}
    </>
  )
}

function ViewingOnlyWindow({ viewing, name, act, onClose }: { viewing: Viewing; name: string; act: Act; onClose: () => void }) {
  const cover = useRef<HTMLDivElement>(null)
  const first = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  useTopLayerCover(cover)
  useEffect(() => {
    first.current?.focus()
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])
  const acts = viewing.mayAct && viewing.person
  const go = async () => { setBusy(true); setProblem(null); try { await act(viewing.person!) } catch (e) { setProblem((e as Error).message); setBusy(false) } }
  return (
    <div ref={cover} className={`${TOP_LAYER_COVER} z-50 flex items-start justify-center bg-scrim/40 px-2 pt-[18vh]`} data-testid="look-only-window"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div role="dialog" aria-modal="true" aria-labelledby="look-only-title" className={cardClasses('w-[min(28rem,100%)] p-4 text-ink')}>
        <h2 id="look-only-title" className="text-base font-semibold">You're viewing as {name}, for viewing only</h2>
        <p className="mt-2 text-sm text-ink-muted">{acts
          ? `Nothing can be changed while viewing. Act as ${name} to change this; what you change is saved as theirs, and you can undo it from the bar.`
          : 'Nothing can be changed while viewing. Exit View as on the bar to change things as yourself.'}</p>
        {problem && <p role="alert" className="mt-2 text-sm text-negative">{problem}</p>}
        <div className="mt-4 flex justify-end gap-2">
          {acts
            ? <><Button onClick={onClose}>Cancel</Button><Button ref={first} variant="primary" loading={busy} onClick={() => void go()} data-testid="look-only-act">Act as {name}</Button></>
            : <Button ref={first} variant="primary" onClick={onClose}>OK</Button>}
        </div>
      </div>
    </div>
  )
}
