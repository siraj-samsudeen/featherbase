// The Forecasting app: one frame (the shared sidebar beside the page) and nine pages, chosen by ?view=. Every page
// is built on the read-only copies of the warehouse (the Run, its days, sales) and the review Tables, and follows the
// newest official Run, so no page carries a month picker. Who a page is for comes from the live org chart (signed_in).
import { UNNAMED_TL, officialRuns } from './teamLeader/live'
import { createElement, useEffect, useState } from 'react'
import { useSidebarRows, type SidebarIcon } from '@featherbase/shop-floor/sidebar'
import { Button, Card, EmptyState, Skeleton } from '@featherbase/shop-floor'
import { loadMe } from './shared/useMe'
import { SectionPage } from './teamLeader/SectionPage'
import { StoreManagerReview } from './storeManager/StoreManagerReview'
import { CategoryHeadReview } from './categoryHead/CategoryHeadReview'
import { RbReview } from './rb/RbReview'
import { ownerOf, reachedLines, type ChainPageProps, type SignedIn } from './shared/chainPage'
import { FilterBar } from '@featherbase/shop-floor'
import { chosenIn } from './shared/filters'
import { reachAfter, reachBar, type ReachAt } from './shared/reachBar'
import { loadRealChain, type Chain } from './shared/chainData'
import { madeUpChain } from './shared/madeUpChain'
import { RecordPagesProvider } from '@featherbase/shop-floor'
import { UnassignedPage } from './unassigned/UnassignedPage'
import { AttentionPage } from './attention/AttentionPage'
import { DayReviewPage } from './dayReview/DayReviewPage'
import { StorePage } from './teamLeader/StorePage'
import { ReachDayReviewPage } from './reach/ReachDayReviewPage'
import { ReachAttentionPage } from './reach/ReachAttentionPage'
import type { Reach } from './reach/live'
import { ChangesPage } from './changes/ChangesPage'
import { ReasonsPage } from './reasons/ReasonsPage'
import { LookOnly } from '@featherbase/shop-floor'

const VIEWS = [
  { key: 'sections', label: 'Sections', group: 'Forecasts', icon: 'building' as SidebarIcon },
  { key: 'section', label: 'My Section', group: 'Forecasts', icon: 'grid' as SidebarIcon },
  { key: 'attention', label: 'Needs Your Attention', group: 'Forecasts', icon: 'alert' as SidebarIcon },
  { key: 'days', label: 'Day Review', group: 'Forecasts', icon: 'calendar' as SidebarIcon },
  { key: 'unassigned', label: 'No Section', group: 'Forecasts', icon: 'warning' as SidebarIcon },
  { key: 'store-review', label: 'Store Manager Review', group: 'Forecasts', icon: 'store' as SidebarIcon },
  { key: 'category-review', label: 'Category Review', group: 'Forecasts', icon: 'table' as SidebarIcon },
  { key: 'rb-review', label: 'RB Review', group: 'Forecasts', icon: 'chart' as SidebarIcon },
  // #1467: every change, final or waiting; a row only for the people whose changes are final (signed_in.changes)
  { key: 'changes', label: 'Changes', group: 'Forecasts', icon: 'list' as SidebarIcon },
  // #1500 B6: the one list of reasons, official and proposed; a System Manager's
  { key: 'reasons', label: 'Reasons', group: 'Forecasts', icon: 'tag' as SidebarIcon },
] as const
type View = typeof VIEWS[number]['key']

export const address = (view: View, extra: Record<string, string> = {}) => {
  const q = new URLSearchParams(window.location.search)
  q.set('view', view)
  q.delete('month')
  for (const k of ['store', 'section', 'division', 'subdivision', 'category', 'subcategory', 'tab', 'dview', 'day', 'rows', 'line', 'tl', 'reach', 'region', 'at']) q.delete(k)
  for (const [k, v] of Object.entries(extra)) q.set(k, v)
  return `?${q}`
}

/** The section an administrator is looking at (?store&section&tl), which Needs Your Attention keeps: it is that section's. */
const sectionInAddress = () => {
  const q = new URLSearchParams(window.location.search), out: Record<string, string> = {}
  for (const k of ['store', 'section', 'tl']) { const v = q.get(k); if (v) out[k] = v }
  return out.store && out.section ? out : {}
}

/** A Store Manager's or RB's Day Review and Needs Your Attention (#4935): ?reach=store&store=LKS, ?reach=region&region=Kerala. */
const reachInAddress = (): Reach | null => {
  const q = new URLSearchParams(window.location.search)
  if (q.get('reach') === 'store' && q.get('store')) return { kind: 'store', store: q.get('store')! }
  if (q.get('reach') === 'region' && q.get('region')) return { kind: 'region', region: q.get('region')! }
  return null
}
const reachParams = (r: Reach | null): Record<string, string> => (!r ? {} : r.kind === 'store' ? { reach: 'store', store: r.store } : { reach: 'region', region: r.region })

// #1385 (slice 4): the pages are rows the shared sidebar draws from data, in its Forecasts section.
// Approvals is its own row, shown only to whoever decides sent changes (a Store Manager today, or an administrator):
// Store Manager Review's Approvals tab, addressed directly.
const APPROVALS = { id: 'approvals', label: 'Approvals', icon: 'check' as SidebarIcon }
const approvalsAddress = () => address('store-review', { tab: 'approvals' })
function Sidebar({ current }: { current: View }) {
  const [decides, setDecides] = useState(false)
  const [changes, setChanges] = useState(false)
  const [admin, setAdmin] = useState(false)
  useEffect(() => { void loadMe().then(me => { setDecides(!!me?.decides); setChanges(!!me?.changes); setAdmin(!!me?.admin) }) }, [])
  const where = (key: View) => key === 'attention' || key === 'days' ? address(key, reachInAddress() ? reachParams(reachInAddress()) : sectionInAddress()) : address(key)
  const items = VIEWS.filter(v => (v.key !== 'changes' || changes) && (v.key !== 'reasons' || admin)).flatMap(v => [{ id: v.key as string, label: v.label as string, address: where(v.key), icon: v.icon },
    ...(v.key === 'store-review' && decides ? [{ ...APPROVALS, address: approvalsAddress() }] : [])])
  const onApprovals = current === 'store-review' && new URLSearchParams(window.location.search).get('tab') === 'approvals'
  useSidebarRows({ current: onApprovals && decides ? approvalsAddress() : where(current), sections: [{ id: 'forecasts', title: 'Forecasts', items }] })
  return createElement('featherbase-sidebar', { 'aria-label': 'Forecasting navigation' })
}
/**
 * Moving between pages stays inside the app (TL-3, #1419): a click on a link that only changes this page's query
 * (the sidebar, a link from one page to another) and Back/Forward redraw the page instead of reloading the
 * document, so the shell stays put and the loaded data is kept. Each move gives the page a fresh mount, so a page
 * still starts from its address as it did after a reload. Opening a new tab or window stays the browser's.
 */
function useInAppNavigation() {
  const [moves, setMoves] = useState(0)
  useEffect(() => {
    const moved = () => setMoves(n => n + 1)
    const click = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      // the shared sidebar's rows are in its shadow root: the click's first target is the link's own part
      const a = (e.composedPath()[0] as Element).closest?.('a[href]') as HTMLAnchorElement | null
      if (!a || (a.target && a.target !== '_self')) return
      const to = new URL(a.href, location.href)
      if (to.origin !== location.origin || to.pathname !== location.pathname) return
      e.preventDefault()
      if (to.search !== location.search) history.pushState(null, '', to.search || '?')
      moved()
      window.scrollTo(0, 0)
    }
    document.addEventListener('click', click)
    window.addEventListener('popstate', moved)
    return () => { document.removeEventListener('click', click); window.removeEventListener('popstate', moved) }
  }, [])
  return moves
}

/** The managers' review pages (#1419): the newest real official Run in the app's tables (a local instance loads one
 *  outside the repository), else the made-up chain; the screen as agreed, with no picker bar above it. A subcategory is
 *  kept in the address (?line=<rowId>) and its record opens here. The Run is read once and kept while the app is open. */
const CHAIN_PAGES = { 'store-review': StoreManagerReview, 'category-review': CategoryHeadReview, 'rb-review': RbReview } as const
type ChainView = keyof typeof CHAIN_PAGES
// the made-up chain only where the made-up fixture Run is installed (a development or stand-in instance, started with
// --made-up-data); an instance with no Run loaded yet (production before the first copy) says so instead of inventing one
type Loaded = { chain: Chain | 'none'; me: SignedIn | null }
/** The Run and who is signed in (#1438): the page opens for that person, matched on the org chart by Employee row. */
// one load per month: the newest Run's ('') or the month a link names (?month=YYYY-MM, the Day Review's "Review the month")
const chainLoads = new Map<string, Promise<Loaded>>()
const loadChain = (month = '') => {
  if (!chainLoads.has(month)) chainLoads.set(month, Promise.all([
    loadRealChain(month || null).then(async real => real
      ?? ((await officialRuns()).some(r => r.model === 'made_up') ? madeUpChain() : 'none' as const)),
    loadMe(),
  ]).then(([chain, me]) => ({ chain, me }), e => { chainLoads.delete(month); throw e }))
  return chainLoads.get(month)!
}
function ChainPage({ view }: { view: ChainView }) {
  const Page = CHAIN_PAGES[view]
  const [loaded, setLoaded] = useState<{ chain: Chain | 'none'; me: SignedIn | null } | null>(null)
  const [failed, setFailed] = useState(false)
  const month = new URLSearchParams(window.location.search).get('month') ?? ''
  useEffect(() => { loadChain(month).then(setLoaded, () => setFailed(true)) }, [month])
  const q = new URLSearchParams(window.location.search), line = q.get('line')
  if (failed) return <Card><EmptyState title="This page couldn't load" body="Check your connection and try again." action={<Button onClick={() => { setFailed(false); loadChain(month).then(setLoaded, () => setFailed(true)) }}>Try again</Button>} /></Card>
  if (!loaded) return <Skeleton label="Opening the review" lines={8} />
  const { chain, me } = loaded
  if (chain === 'none') return <Card><EmptyState title="No official Run is loaded yet" body="The month opens here once Feather Forecast's official Run is loaded." /></Card>
  const retry = () => { setLoaded(null); chainLoads.delete(month); loadChain(month).then(setLoaded, () => setFailed(true)) }
  if (!me) return <Card><EmptyState title="We couldn't tell who you are" body="The review opens for your job on the org chart, and that couldn't be read just now. Try again in a moment." action={<Button onClick={retry}>Try again</Button>} /></Card>
  // the signed-in person's own page; ?as=<Employee row> only for an administrator, as "view as"
  const owner = ownerOf(view, chain, me, q.get('as'))
  if ('missing' in owner) return <Card><EmptyState title={owner.missing.title} body={owner.missing.body} /></Card>
  const props: ChainPageProps = {
    chain, person: owner.person, admin: me.admin, me,
    // a subcategory's link keeps the filter bar's values, so it reopens the same view (#1465)
    hrefFor: l => address(view, { ...chosenIn(window.location.search), line: l.rowId, ...(month ? { month } : {}) }),
    openLine: line,
    // the Store Manager's and RB's Day Review and Needs Your Attention, as tabs beside the review's own (#4935)
    pagesFor: view === 'category-review' ? undefined : at => {
      const reach: Record<string, string> = 'store' in at ? { reach: 'store', store: at.store } : { reach: 'region', region: at.region }
      return [{ id: 'days', label: 'Days', href: address('days', reach) }, { id: 'attention', label: 'Needs Your Attention', href: address('attention', reach) }]
    },
    onOpenLine: rowId => {
      const q = new URLSearchParams(window.location.search)
      if (rowId) q.set('line', rowId); else q.delete('line')
      history.replaceState(null, '', `?${q}`)
    },
  }
  return (
    <RecordPagesProvider pageFor={(table, rowId) => (table === 'forecasting.forecast_line_month' ? address(view, { line: rowId, ...(month ? { month } : {}) }) : undefined)}>
      <Page {...props} />
    </RecordPagesProvider>
  )
}

/** Day Review's and Needs Your Attention's filter bar (#1465): Region, Store and Section over the signed-in person's
 *  places, each choice opening that region's, store's or section's page. Drawn only where they have a choice. */
function ReachFilters({ view }: { view: 'days' | 'attention' }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => { loadChain().then(setLoaded, () => {}) }, [])
  if (!loaded || loaded.chain === 'none' || !loaded.me) return null
  const { chain, me } = loaded
  const lines = reachedLines(chain, me)
  const r = reachInAddress(), s = sectionInAddress()
  const at: ReachAt | null = r ? (r.kind === 'store' ? { kind: 'store', store: r.store } : { kind: 'region', region: r.region })
    : s.store && s.section ? { kind: 'section', store: s.store, section: s.section } : null
  const bar = reachBar(lines, at)
  const choose = (key: 'region' | 'store' | 'section' | string, value: string | null) => {
    const next = reachAfter(lines, at, key as 'region' | 'store' | 'section', value)
    if (!next) return
    const tl = next.kind === 'section' ? chain.sections.find(x => x.store === next.store && x.section === next.section)?.teamLeader.split(', ')[0] : undefined
    const to = next.kind === 'region' ? address(view, { reach: 'region', region: next.region }) : next.kind === 'store' ? address(view, { reach: 'store', store: next.store })
      : address(view, { store: next.store, section: next.section, ...(tl ? { tl } : {}) })
    history.pushState(null, '', to); window.dispatchEvent(new PopStateEvent('popstate'))
  }
  return <FilterBar state={{ ...bar, choose }} />
}

export function ForecastingApp() {
  const moves = useInAppNavigation()
  const params = new URLSearchParams(window.location.search)
  // Whoever looks after the app opens any store's section as its Team Leader would see it:
  // ?view=section&store=<store>&section=<section>&tl=<name> (a loaded Run's sections are not on a chart in the app).
  const asSection = params.get('section') && params.get('store')
    ? { name: params.get('tl') || UNNAMED_TL, role: 'Team Leader', place: `${params.get('store')} · ${params.get('section')}` } : null
  const view = (VIEWS.some(v => v.key === params.get('view')) ? params.get('view') : 'sections') as View
  // a Store Manager's or RB's own Day Review and Needs Your Attention: named in the address
  const reach: Reach | null = reachInAddress()
  const reachWho = reach ? { person: reach.kind === 'store' ? 'Store Manager' : 'RB', role: reach.kind === 'store' ? 'Store Manager' : 'Chief Executive' } : null
  return (
    <div className="fc-shell">
      <Sidebar current={view} />
      <main key={moves} className="fc-page" data-testid={`page-${view}`}>
        <LookOnly />
        {(view === 'days' || view === 'attention') && <ReachFilters view={view} />}
        {CHAIN_PAGES[view as ChainView] ? <ChainPage view={view as ChainView} />
          : view === 'reasons' ? <ReasonsPage />
          : view === 'changes' ? <ChangesPage as={params.get('as')} lineHref={(page, store, line) => address(page, { line, ...(page === 'store-review' ? { store } : {}) })} />
          : view === 'unassigned' ? <UnassignedPage store={params.get('store') ?? ''} href={line => address('unassigned', { line, ...(params.get('store') ? { store: params.get('store')! } : {}) })} />
          : (view === 'days' || view === 'attention') && reach && reachWho ? (view === 'days'
            ? <ReachDayReviewPage key={JSON.stringify(reach)} reach={reach} {...reachWho} at={(params.get('at') ?? '').split('›').filter(Boolean)}
              onAt={p => address('days', { ...reachParams(reach), ...(p.length ? { at: p.join('›') } : {}) })}
              reviewHref={m => address(reach.kind === 'store' ? 'store-review' : 'rb-review', { ...(reach.kind === 'store' ? { store: reach.store } : {}), month: m })}
              lineHref={(rowId, m) => address(reach.kind === 'store' ? 'store-review' : 'rb-review', { ...(reach.kind === 'store' ? { store: reach.store } : {}), line: rowId, month: m })} />
            : <ReachAttentionPage key={JSON.stringify(reach)} reach={reach} {...reachWho}
              lineHref={f => address(reach.kind === 'store' ? 'store-review' : 'rb-review', { ...(f.place ? { store: f.place.store } : {}), ...(f.place?.rowId ? { line: f.place.rowId } : {}) })} />)
          : view === 'sections' || !asSection ? <StorePage store={params.get('store')}
            wholeStoreHref={view === 'attention' || view === 'days' ? store => address(view, { reach: 'store', store }) : undefined}
            sectionHref={(store, s) => address(view === 'attention' || view === 'days' ? view : 'section', { store, section: s.section, ...(s.teamLeaders[0] ? { tl: s.teamLeaders[0] } : {}) })}
            noSectionHref={store => address('unassigned', { store })} onStore={store => { history.pushState(null, '', address('sections', { store })); window.dispatchEvent(new PopStateEvent('popstate')) }} />
          : view === 'section' ? <SectionPage key={`${asSection.place}|${params.get('month') ?? ''}`} viewer={asSection} month={params.get('month')}
            sectionHref={(store, s) => address('section', { store, section: s.section, ...(s.teamLeaders[0] ? { tl: s.teamLeaders[0] } : {}) })}
            storeHref={store => address('sections', { store })}
            href={line => address('section', { line, ...(params.get('month') ? { month: params.get('month')! } : {}), store: params.get('store')!, section: params.get('section')!, ...(params.get('tl') ? { tl: params.get('tl')! } : {}) })} />
          : view === 'attention' ? <AttentionPage key={asSection.place} viewer={asSection}
            reviewHref={(line, band) => `${address('section', sectionInAddress())}#${new URLSearchParams({ open: line, ...(band ? { band } : {}) })}`}
            onReview={href => { history.pushState(null, '', href); window.dispatchEvent(new PopStateEvent('popstate')) }} />
          : <DayReviewPage key={asSection.place} viewer={asSection}
            href={line => address('section', { line, ...sectionInAddress() })} monthHref={address('section', sectionInAddress())} />}
      </main>
    </div>
  )
}
