// #1497 (Siraj, 02-Dec-2026, option C): while View as only looks, each page still draws what the person may do. The
// first touch of a write control (a click on a button that would change something, or focus on a field of a form that
// would) is stopped before anything opens or is typed, and a window says it is viewing only; a tester who holds an
// Act as role is offered to act as the same person. One line above every page says the same before anyone tries.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Notice, TOP_LAYER_COVER, cardClasses, useTopLayerCover } from '@featherbase/shop-floor'
import { useViewing } from './useMe'
import { WRITE_ATTRIBUTE, actAs, isWriteControl, isWriteField, type Viewing } from './viewing'
import './forecasting.css'

type Act = (person: string) => Promise<void>

/** A part of a page whose buttons and fields change something: while View as only looks, they explain instead. */
export const Writes = ({ children }: { children: ReactNode }) => <div {...{ [WRITE_ATTRIBUTE]: '' }} className="contents">{children}</div>

/** The line above every page, and the guard on its write controls. The app reads /api/view_as; a story passes its own. */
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
          <button type="button" className="fr-link" data-testid="look-only-act-as" onClick={() => setAsked(true)}>Act as</button>.</>}</Notice>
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
