// The Forecasting app: one frame (the shared sidebar beside the page) and seven pages, chosen by ?view=.
// Baseline on made-up data (#4870 in the warehouse repo): Runs, bases and sales come from madeUp.ts and
// sales.ts; numbers, their history, Review questions and ideas are Featherbase rows. The month is
// picked beside "Viewing as" and kept in the address (?month=), as Dash's top-bar Month picker keeps it.
import { UNNAMED_TL, officialRuns } from './teamLeader/live'
import { createElement, useCallback, useEffect, useState, type ReactNode } from 'react'
import { useSidebarRows, type SidebarIcon } from '@featherbase/shop-floor/sidebar'
import { Button, Card, EmptyState, Field, PersonLabel, Select, Skeleton } from '@featherbase/shop-floor'
import { listAll, readOp, saveRow } from './api'
import { PEOPLE, person, type Person } from './madeUp'
import { COPIES_ONLY, DATASET } from './dataset'
import { signedIn } from './startup'
import { MONTH_OPTIONS, monthOf, type Month } from './months'
import { ChartsPage } from './ChartsPage'
import { MyNumbersPage, unseenFor } from './MyNumbersPage'
import { WorkspacePage } from './WorkspacePage'
import { ReviewMonthPage } from './ReviewMonthPage'
import { IdeasPage, NumbersPage, ResultsPage, ReviewPage, RunsPage } from './pages'
import { SectionPage } from './teamLeader/SectionPage'
import { StoreManagerReview } from './storeManager/StoreManagerReview'
import { CategoryHeadReview } from './categoryHead/CategoryHeadReview'
import { RbReview } from './rb/RbReview'
import { ownerOf, reachedLines, type ChainPageProps, type SignedIn } from './shared/chainPage'
import { FilterBar } from './shared/FilterBar'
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

export interface NumberRow {
  row_id: string; month: string; run: string; store: string; section: string; scope_level: 'Store' | 'Division' | 'Category' | 'Subcategory'; scope_name: string; weeks: string | null
  kind: string; value: number; weights_json: string | null; entered_by: string; entered_by_role: string; entered_on: string
  reason: string; status: 'Waiting' | 'Applied' | 'Reference' | 'Not approved' | 'Withdrawn'; waiting_on: string | null
  /** Who last changed it: the server checks their area. */
  changed_by: string | null
  /** A percent number's percent (−100 for a closure), kept as a percent; its rupees are worked out when shown. */
  percent: number | null
}
export interface DecisionRow { row_id: string; number: string | null; month: string; store: string; scope_level: string | null; scope_name: string; weeks: string | null
  decision: string; decided_by: string; note: string | null; decided_on: string }
export interface QuestionRow { row_id: string; ref: string; month: string; scope: string; question: string; detail: string | null; asked_by: string; asked_on: string
  answer: string | null; answered_by: string | null; answered_on: string | null; outcome: string; impact: string | null; follow_up: string | null; idea_ref: string | null; follow_up_on: string | null }
/** One entry in a Review question's thread: a reply, the answer, an outcome change, a follow-up. */
export interface ReviewNote { row_id: string; question: string; kind: string; by: string; on: string; text: string | null; from_outcome: string | null; to_outcome: string | null }
export interface IdeaRow { row_id: string; ref: string; label: string; title: string; kind: string; raised_by: string; raised_on: string; why: string; tried: string; found: string
  verdict: string; outcome: string; status_note: string; decided_on: string; revisit: string | null; areas: string | null; evidence: string | null
  decided_by: string | null; reason: string | null; revisit_on: string | null; related: string | null; question_ref: string | null }
/** One change to an idea, kept in its history. */
export interface IdeaChange { row_id: string; idea: string; changed_by: string; changed_on: string; change: string }

/** Why a day sold more or less than its forecast (ReviewMonthPage): the causes, one a line, and a note. */
export interface ExplanationRow { row_id: string; month: string; store: string; scope_level: string; scope_name: string; day: number; causes: string; note: string | null
  explained_by: string; explained_by_role: string | null; explained_on: string }
export interface Data { explanations: ExplanationRow[]; numbers: NumberRow[]; decisions: DecisionRow[]; questions: QuestionRow[]; ideas: IdeaRow[]; ideaHistory: IdeaChange[]; reviewNotes: ReviewNote[] }
export interface Ctx { data: Data; viewer: Person; month: Month; reload: () => Promise<void>; save: typeof saveRow }

const VIEWS = [
  { key: 'sections', label: 'Sections', group: 'Forecasts', icon: 'building' as SidebarIcon },
  { key: 'section', label: 'My Section', group: 'Forecasts', icon: 'grid' as SidebarIcon },
  { key: 'attention', label: 'Needs Your Attention', group: 'Forecasts', icon: 'alert' as SidebarIcon },
  { key: 'days', label: 'Day Review', group: 'Forecasts', icon: 'calendar' as SidebarIcon },
  { key: 'unassigned', label: 'No Section', group: 'Forecasts', icon: 'warning' as SidebarIcon },
  { key: 'store-review', label: 'Store Manager Review', group: 'Forecasts', icon: 'store' as SidebarIcon },
  { key: 'category-review', label: 'Category Review', group: 'Forecasts', icon: 'table' as SidebarIcon },
  { key: 'rb-review', label: 'RB Review', group: 'Forecasts', icon: 'chart' as SidebarIcon },
  { key: 'forecasts', label: 'Workspace', group: 'Forecasts', icon: 'table' as SidebarIcon },
  { key: 'numbers', label: 'Ledger', group: 'Forecasts', icon: 'check' as SidebarIcon },
  { key: 'mine', label: 'My Numbers', group: 'Forecasts', icon: 'person' as SidebarIcon },
  { key: 'runs', label: 'Runs & Targets', group: 'Forecasts', icon: 'rows' as SidebarIcon },
  { key: 'results', label: 'Results', group: 'Learning', icon: 'chart' as SidebarIcon },
  { key: 'charts', label: 'Charts', group: 'Learning', icon: 'trend' as SidebarIcon },
  { key: 'review', label: 'Review', group: 'Learning', icon: 'refresh' as SidebarIcon },
  { key: 'ideas', label: 'Idea Register', group: 'Learning', icon: 'idea' as SidebarIcon },
] as const
type View = typeof VIEWS[number]['key']

/** The pages of the review, which follow the newest official Run, not the month picked for the older pages. */
const RUN_VIEWS: string[] = ['sections', 'section', 'attention', 'days', 'unassigned', 'store-review', 'category-review', 'rb-review']
/** The pages built on the read-only copies: all a hosted instance without the made-up data offers. */
const COPY_VIEWS: string[] = [...RUN_VIEWS]
const SHOWN = COPIES_ONLY ? VIEWS.filter(v => COPY_VIEWS.includes(v.key)) : VIEWS

export const address = (view: View, extra: Record<string, string> = {}) => {
  const q = new URLSearchParams(window.location.search)
  q.set('view', view)
  if (RUN_VIEWS.includes(view)) q.delete('month')
  for (const k of ['store', 'level', 'name', 'weeks', 'pane', 'q', 'idea', 'question', 'show', 'division', 'subdivision', 'category', 'subcategory', 'sub', 'section', 'tab', 'dview', 'day', 'rows', 'line', 'practice', 'tl', 'reach', 'region', 'at', ...CHART_KEYS]) q.delete(k)
  for (const [k, v] of Object.entries(extra)) q.set(k, v)
  return `?${q}`
}

/** The Charts page's own choices in the address; another page drops them. */
export const CHART_KEYS = ['chart', 'region', 'stores', 'subs', 'pick', 'top', 'within', 'bars']

/** The month kept in the address (?month=); none or an unknown one: the current month. */
const monthInAddress = () => monthOf(new URLSearchParams(window.location.search).get('month')).key

/**
 * The page's month, as Dash's top-bar Month picker keeps it: in the address, so it carries to every
 * page (address() keeps it) and survives a reload. An address with no valid month gets the current
 * one written in place (no Back step); a choice is a new history entry, and Back/Forward follow it.
 */
function useMonth() {
  const [key, setKey] = useState(monthInAddress)
  const write = (next: string, replace: boolean) => {
    const q = new URLSearchParams(window.location.search)
    q.set('month', next)
    history[replace ? 'replaceState' : 'pushState'](null, '', `?${q}`)
  }
  useEffect(() => {
    // the review's own pages (and the default page, Sections) carry no month: they follow the newest official Run
    const here = new URLSearchParams(window.location.search).get('view')
    const runPage = !here || RUN_VIEWS.includes(here)
    if (!runPage && new URLSearchParams(window.location.search).get('month') !== monthInAddress()) write(monthInAddress(), true)
    const fromHistory = () => setKey(monthInAddress())
    window.addEventListener('popstate', fromHistory)
    return () => window.removeEventListener('popstate', fromHistory)
  }, [])
  const choose = (next: string) => { if (next === key) return; write(next, false); setKey(next) }
  return [monthOf(key), choose] as const
}

/** Waiting for this person: numbers whose next step is theirs. */
export const waitingFor = (data: Data, viewer: Person) => data.numbers.filter(n => n.status === 'Waiting' && n.waiting_on === viewer.name)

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

// #1385 (slice 4): the pages are rows the shared sidebar draws from data, in its Forecasts and Learning sections.
function Sidebar({ current, waiting, news }: { current: View; waiting: number; news: number }) {
  const groups = ['Forecasts', 'Learning'].filter(g => SHOWN.some(v => v.group === g))
  const where = (key: View) => key === 'attention' || key === 'days' ? address(key, reachInAddress() ? reachParams(reachInAddress()) : sectionInAddress()) : address(key)
  const rows = groups.map(group => ({
    id: group.toLowerCase(),
    title: group,
    items: SHOWN.filter(v => v.group === group).map(v => ({
      id: v.key,
      label: v.label,
      address: where(v.key),
      icon: v.icon,
      ...(v.key === 'numbers' && waiting > 0 && { count: waiting }),
      ...(v.key === 'mine' && news > 0 && { count: news }),
    })),
  }))
  useSidebarRows({ current: where(current), sections: rows })
  return createElement('featherbase-sidebar', { 'aria-label': 'Forecasting navigation' })
}

/** Made-up people only: the baseline shows each one's view without separate sign-ins. The month sits beside it. */
function ViewingAs({ viewer, onChange, month, onMonth, signedIn }: { viewer: Person; onChange: (id: string) => void; month: Month; onMonth: (key: string) => void; signedIn: boolean }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-72"><PersonLabel rowId={viewer.code} name={viewer.name} label={{ code: viewer.code, role: viewer.role, place: viewer.place }} canOpen={false} className="w-full" /></div>
      {!signedIn && <div className="w-56">
        <Field label={DATASET ? 'Viewing as' : 'Viewing as (made-up people)'}>
          <Select value={viewer.id} onChange={e => onChange(e.target.value)} data-testid="viewing-as">
            {PEOPLE.map(p => <option key={p.id} value={p.id}>{p.name} · {p.role}</option>)}
          </Select>
        </Field>
      </div>}
      <div className="w-52">
        <Field label="Month">
          <Select value={month.key} onChange={e => onMonth(e.target.value)} data-testid="month">
            {MONTH_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select>
        </Field>
      </div>
    </div>
  )
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="fc-title">{title}</h1>
        {actions}
      </div>
      {children}
    </>
  )
}

/** A month with no engine Run yet: nothing to show or change until it is in. */
export function NoRunYet({ month, what }: { month: Month; what: string }) {
  return <Card><EmptyState title={`${month.label} has no Run yet`} body={`The engine writes ${month.name}'s official Run at the end of ${month.before}. ${what}`} /></Card>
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
let meLoad: Promise<SignedIn | null> | null = null
/** Who is signed in, or null when that couldn't be told: the page then opens for nobody (fails closed). */
const loadMe = () => (meLoad ??= readOp<SignedIn>('signed_in').catch(() => { meLoad = null; return null }))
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
    chain, person: owner.person, admin: me.admin,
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
  // Whoever looks after the app opens as the top of the chain (the Chief Executive), not the first name in the list.
  const top = (PEOPLE.find(p => p.role === 'Chief Executive') ?? PEOPLE[0]).id
  const [viewerId, setViewerId] = useState(() => params.get('as') ?? localStorage.getItem('fc_viewer') ?? top)
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  // Signed in as a made-up forecaster: the page is theirs, and the server checks the same person. The
  // Administrator keeps "Viewing as", to see any made-up person's view.
  const [me, setMe] = useState<Person | null>(null)
  // Someone signed in who is neither on the chart nor looks after the app sees nobody's view.
  const [offChart, setOffChart] = useState('')
  useEffect(() => {
    fetch('/api/whoami', { credentials: 'same-origin' }).then(r => r.json()).then((u: { row_id?: string; full_name?: string; roles?: string[] }) => {
      const who = signedIn(u, name => PEOPLE.some(p => p.name === name), COPIES_ONLY)
      if (who === 'on-chart') setMe(PEOPLE.find(p => p.name === u.full_name)!)
      if (who === 'off-chart') setOffChart(u.full_name || 'You')
    }, () => {})
  }, [])
  const viewer = me ?? person(PEOPLE.some(p => p.id === viewerId) ? viewerId : top)
  // Whoever looks after the app opens any store's section as its Team Leader would see it:
  // ?view=section&store=<store>&section=<section>&tl=<name> (a loaded Run's sections are not on the made-up chart).
  const asSection = !me && params.get('section') && params.get('store')
    ? { name: params.get('tl') || UNNAMED_TL, role: 'Team Leader', place: `${params.get('store')} · ${params.get('section')}` } : null
  // A Team Leader opens on their own section's review (#1419); everyone else on the Workspace.
  const view = (SHOWN.some(v => v.key === params.get('view')) ? params.get('view') : viewer.role === 'Team Leader' && me ? 'section' : 'sections') as View
  // a Store Manager's or RB's own Day Review and Needs Your Attention: named in the address, or theirs when signed in
  const reach: Reach | null = reachInAddress() ?? (me?.role === 'Store Manager' ? { kind: 'store', store: me.place.split(' · ')[0] } : me?.role === 'Chief Executive' ? { kind: 'region', region: 'Kerala' } : null)
  const reachWho = reach ? { person: me?.name ?? (reach.kind === 'store' ? 'Store Manager' : 'RB'), role: me?.role ?? (reach.kind === 'store' ? 'Store Manager' : 'Chief Executive') } : null
  const [month, chooseMonth] = useMonth()

  const reload = useCallback(async () => {
    try {
      const [numbers, decisions, questions, ideas, ideaHistory, reviewNotes, explanations] = await Promise.all([
        listAll<NumberRow>('forecasting.number', ['month', 'run', 'store', 'section', 'scope_level', 'scope_name', 'weeks', 'kind', 'value', 'weights_json', 'entered_by', 'entered_by_role', 'entered_on', 'reason', 'status', 'waiting_on', 'changed_by', 'percent']),
        listAll<DecisionRow>('forecasting.decision', ['number', 'month', 'store', 'scope_level', 'scope_name', 'weeks', 'decision', 'decided_by', 'decided_by_role', 'note', 'decided_on']),
        listAll<QuestionRow>('forecasting.review_question', ['ref', 'month', 'scope', 'question', 'detail', 'asked_by', 'asked_on', 'answer', 'answered_by', 'answered_on', 'outcome', 'impact', 'follow_up', 'idea_ref', 'follow_up_on']),
        listAll<IdeaRow>('forecasting.idea', ['ref', 'label', 'title', 'kind', 'raised_by', 'raised_on', 'why', 'tried', 'found', 'verdict', 'outcome', 'status_note', 'decided_on', 'revisit', 'areas', 'evidence', 'decided_by', 'reason', 'revisit_on', 'related', 'question_ref']),
        listAll<IdeaChange>('forecasting.idea_history', ['idea', 'changed_by', 'changed_on', 'change']),
        listAll<ReviewNote>('forecasting.review_note', ['question', 'kind', 'by', 'on', 'text', 'from_outcome', 'to_outcome']),
        listAll<ExplanationRow>('forecasting.explanation', ['month', 'store', 'scope_level', 'scope_name', 'day', 'causes', 'note', 'explained_by', 'explained_by_role', 'explained_on'])])
      // A Currency column comes back as text ("750000.00"); the pages add and compare it.
      setData({ numbers: numbers.map(n => ({ ...n, value: Number(n.value), percent: n.percent == null ? null : Number(n.percent) })), decisions, questions, ideas, ideaHistory, reviewNotes, explanations }); setFailed(false)
    } catch (e) {
      if ((e as { status?: number }).status === 401) window.location.href = `/featherbase/login?next=${encodeURIComponent(location.pathname + location.search)}`
      setFailed(true)
    }
  }, [])
  useEffect(() => { void reload() }, [reload])

  const pick = (id: string) => {
    setViewerId(id)
    try { localStorage.setItem('fc_viewer', id) } catch { /* private window */ }
    const q = new URLSearchParams(window.location.search); q.set('as', id); history.replaceState(null, '', `?${q}`)
  }

  const ctx: Ctx | null = data ? { data, viewer, month, reload, save: saveRow } : null
  // My Numbers' count of updates not yet seen; opening the page marks them seen and redraws the sidebar.
  const [, setSeen] = useState(0)
  return (
    <div className="fc-shell">
      <Sidebar current={view} waiting={data ? waitingFor(data, viewer).length : 0} news={data ? unseenFor(data, viewer).length : 0} />
      <main key={moves} className="fc-page" data-testid={`page-${view}`}>
        {/* the managers' pages find the signed-in person on the live org chart themselves (#1438), not the made-up one */}
        {offChart && !CHAIN_PAGES[view as ChainView] ? <Card><EmptyState title="You are not on the forecasting org chart" body={`${offChart} has no store, section or merchandise to review in this month's Run. If that is wrong, your job or merchandise assignment needs setting up in Featherbase.`} /></Card> : <>
        {/* My Section is the screen as agreed (#1419): no picker bar above it for the person it belongs to. */}
        {!(view === 'section' || view === 'attention' || view === 'days' || view === 'unassigned' || view === 'sections' || CHAIN_PAGES[view as ChainView]) && <ViewingAs viewer={viewer} onChange={pick} month={month} onMonth={chooseMonth} signedIn={!!me} />}
        {(view === 'days' || view === 'attention') && <ReachFilters view={view} />}
        {failed ? <Card><EmptyState title="This page couldn't load" body="Check your connection and try again." action={<Button onClick={() => void reload()}>Try again</Button>} /></Card>
          : !ctx ? <Skeleton label="Opening Forecasting" lines={6} />
            : CHAIN_PAGES[view as ChainView] ? <ChainPage view={view as ChainView} />
            : view === 'unassigned' ? <UnassignedPage store={params.get('store') || viewer.place.split(' · ')[0]} href={line => address('unassigned', { line, ...(params.get('store') ? { store: params.get('store')! } : {}) })} />
            : (view === 'days' || view === 'attention') && reach && reachWho ? (view === 'days'
              ? <ReachDayReviewPage key={JSON.stringify(reach)} reach={reach} {...reachWho} at={(params.get('at') ?? '').split('›').filter(Boolean)}
                onAt={p => address('days', { ...reachParams(reach), ...(p.length ? { at: p.join('›') } : {}) })}
                reviewHref={m => address(reach.kind === 'store' ? 'store-review' : 'rb-review', { ...(reach.kind === 'store' ? { store: reach.store } : {}), month: m })}
                lineHref={(rowId, m) => address(reach.kind === 'store' ? 'store-review' : 'rb-review', { ...(reach.kind === 'store' ? { store: reach.store } : {}), line: rowId, month: m })} />
              : <ReachAttentionPage key={JSON.stringify(reach)} reach={reach} {...reachWho}
                lineHref={f => address(reach.kind === 'store' ? 'store-review' : 'rb-review', { ...(f.place ? { store: f.place.store } : {}), ...(f.place?.rowId ? { line: f.place.rowId } : {}) })} />)
            : view === 'sections' || ((view === 'section' || view === 'attention' || view === 'days') && !me && !asSection) ? <StorePage store={params.get('store')}
              wholeStoreHref={view === 'attention' || view === 'days' ? store => address(view, { reach: 'store', store }) : undefined}
              sectionHref={(store, s) => address(view === 'attention' || view === 'days' ? view : 'section', { store, section: s.section, ...(s.teamLeaders[0] ? { tl: s.teamLeaders[0] } : {}) })}
              noSectionHref={store => address('unassigned', { store })} onStore={store => { history.pushState(null, '', address('sections', { store })); window.dispatchEvent(new PopStateEvent('popstate')) }} />
            : view === 'section' ? <SectionPage key={`${asSection ? asSection.place : viewer.id}|${params.get('month') ?? ''}`} viewer={asSection ?? viewer} month={params.get('month')}
              sectionHref={asSection ? (store, s) => address('section', { store, section: s.section, ...(s.teamLeaders[0] ? { tl: s.teamLeaders[0] } : {}) }) : undefined}
              storeHref={store => address('sections', { store })}
              href={line => address('section', { line, ...(params.get('month') ? { month: params.get('month')! } : {}), ...(asSection ? { store: params.get('store')!, section: params.get('section')!, ...(params.get('tl') ? { tl: params.get('tl')! } : {}) } : {}) })} />
            : view === 'attention' ? <AttentionPage key={asSection ? asSection.place : viewer.id} viewer={asSection ?? viewer}
              reviewHref={(line, band) => `${address('section', sectionInAddress())}#${new URLSearchParams({ open: line, ...(band ? { band } : {}) })}`}
              onReview={href => { history.pushState(null, '', href); window.dispatchEvent(new PopStateEvent('popstate')) }} />
            : view === 'days' ? <DayReviewPage key={asSection ? asSection.place : viewer.id} viewer={asSection ?? viewer}
              href={line => address('section', { line, ...sectionInAddress() })} monthHref={address('section', sectionInAddress())} />
            : view === 'forecasts' ? (DATASET ? <ReviewMonthPage ctx={ctx} /> : <WorkspacePage ctx={ctx} />)
              : view === 'numbers' ? <NumbersPage ctx={ctx} />
              : view === 'mine' ? <MyNumbersPage key={viewer.id} ctx={ctx} onSeen={() => setSeen(t => t + 1)} />
                : view === 'runs' ? <RunsPage ctx={ctx} />
                  : view === 'results' ? <ResultsPage ctx={ctx} />
                  : view === 'charts' ? <ChartsPage key={month.key} ctx={ctx} />
                    : view === 'review' ? <ReviewPage ctx={ctx} />
                      : <IdeasPage ctx={ctx} />}</>}
      </main>
    </div>
  )
}
