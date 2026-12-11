// How an app's page opens (#1557; agreed for Forecasting in #1419 and #1454), written once. The app makes its first
// reads; then its screen opens, or the page says one of four things plainly: sign in again (and come back here), you
// have no access (never a misleading "nothing here"), nothing is loaded yet, or it couldn't load (try again).
//
//   createRoot(root).render(<AppStart ready={firstReads} app={async () => (await import('./App')).App}
//     opening="Opening your orders…" noAccess={{ title, body }} noData={{ title, body }} />)
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { Button } from './Button'
import { EmptyState } from './EmptyState'
import { ProblemPage } from './ProblemPage'

interface Words { title: ReactNode; body: ReactNode }
type Stage = { at: 'opening' | 'no-data' | 'no-access' | 'failed' } | { at: 'open'; App: ComponentType }

/** Where a person signs in, coming back to the address they were at. */
const signInAgain = () => { location.href = `/featherbase/login?next=${encodeURIComponent(`${location.pathname}${location.search}${location.hash}`)}` }

export function AppStart({ ready, app, opening = 'Opening…', noAccess, noData, refused }: {
  /** The app's first reads: whether there is anything to show. A refusal it throws decides what the page says. */
  ready: () => Promise<'open' | 'no-data'>
  /** The app's screen, fetched only once the page opens. */
  app: () => Promise<ComponentType>
  /** What the page says while the first reads are out. */
  opening?: string
  /** The app's words for someone it is not open to: who it is for, and whom to ask. */
  noAccess: Words
  /** The app's words for "nothing is loaded yet". Needed only if `ready` can answer 'no-data'. */
  noData?: Words
  /** A refusal that is not a 403 but still means "no access", which only the app can tell (a person with no place). */
  refused?: (error: unknown) => boolean
}) {
  const [stage, setStage] = useState<Stage>({ at: 'opening' })
  // once: the reads are the app's first, and a retry is a reload
  useEffect(() => {
    let live = true
    const show = (next: Stage) => { if (live) setStage(next) }
    void (async () => {
      try {
        if ((await ready()) === 'no-data') return show({ at: 'no-data' })
        const App = await app()
        show({ at: 'open', App })
      } catch (error) {
        const status = (error as { status?: number } | null)?.status
        if (status === 401) return signInAgain()
        show({ at: status === 403 || refused?.(error) ? 'no-access' : 'failed' })
      }
    })()
    return () => { live = false }
  }, [])
  if (stage.at === 'open') return <stage.App />
  if (stage.at === 'opening') return <p className="p-6 text-sm text-ink-muted" data-testid="app-opening">{opening}</p>
  if (stage.at === 'no-data') return <div data-testid="app-no-data"><EmptyState title={noData?.title ?? 'Nothing here yet'} body={noData?.body ?? 'There is nothing to show yet.'} /></div>
  if (stage.at === 'no-access')
    return <ProblemPage kind="no-access" title={noAccess.title} body={noAccess.body} action={<a className="text-sm font-medium text-action hover:underline" href="/featherbase/">Back to Featherbase</a>} />
  return <ProblemPage kind="failed" title="This page couldn't load" body="Check your connection and try again." action={<Button onClick={() => location.reload()}>Try again</Button>} />
}
