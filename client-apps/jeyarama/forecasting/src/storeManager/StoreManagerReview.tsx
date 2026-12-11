// The Store Manager review (#1419), faithful to the prototype agreed on 27-Nov-2026: one store, every Team
// Leader's section, against AOP. The Store Manager approves, edits or sends back the Team Leaders' proposals and
// may set a subcategory's number themselves. Three layouts the reader picks (Two Tabs, Approvals on Top, Section
// Board), the store seen as it is laid out (floor › section) or as it is bought (division › … › category).
// Composed from src/shared; runs on the made-up chain (store LKS) until the copied Run is in the app's tables.
import { Fragment, useMemo, useState, type ReactNode } from 'react'
import { ChipButton, RecordLink, RowPersonLabel, StatusPill, TABLE_CLASSES, cellClasses, cx, headCellClasses, type ColumnKind } from '@featherbase/shop-floor'
import { combine, inr, pc, storeStepOf, type HelpTopic, type Line } from '../shared/model'
import { MERCHANDISE, STORE_LAYOUT, LEVEL, multiCategory, pathTo, valueOnly, type Level, type TreeNode } from '../shared/levels'
import { KpiTiles, Tile } from '../shared/KpiTiles'
import { ReviewFrame, useView } from '../shared/ReviewFrame'
import { LINE_TABLE, ReviewTree } from '../shared/ReviewTree'
import { MANAGER_VIEW, PartsLegend, ReviewToolbar, ToolbarChoice } from '../shared/ReviewToolbar'
import { useScope } from '../shared/ScopeSearch'
import { KINDS, type Kind, type Scope } from '../shared/scope'
import { useChainReview, type ChainReview } from '../shared/useChainReview'
import { nodeWaiting, ProposalCard } from '../shared/Proposals'
import { LinePanel } from '../shared/LinePanel'
import { ChangeForm } from '../shared/ChangeForm'
import { Questions } from '../shared/Questions'
import { HelpTab } from '../shared/Help'
import { aopText, aopTone } from '../shared/Aop'
import { useReasons } from '../shared/reasons'
import { ReasonList } from '../shared/records'
import { chainHeader, reviewLines, type ChainPageProps } from '../shared/chainPage'
import { can, roleForTotal, type Action } from '../shared/can'
import { lineAt, storeSeat } from '../shared/seat'
import type { SortKey } from '../shared/MeasureTable'
import { boardOrder, focusOpen, fullyAnswered, meterWidth, sectionKey, sectionLine, sectionsOf, type SectionSummary } from './sections'
import { useFilters } from '../shared/FilterBar'
import { chosenWords } from '../shared/filters'
import '../shared/forecasting.css'
import './storeManager.css'
import { Writes } from '@featherbase/shop-floor'

/** One row of views, Help last (the prototype's views()): The Store, Approvals, the Section Board. */
const SCREENS = ['store', 'approvals', 'board', 'help']
/** One store: a floor, section or merchandise, never another store; several stores add the store. */
const KINDS_ONE: Kind[] = ['floor', 'section', 'division', 'subdivision', 'category', 'subcategory']
const KINDS_MANY: Kind[] = ['store', ...KINDS_ONE]
type Pivot = 'layout' | 'merch'
const toggle = (s: Set<string>, id: string) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n }

export function StoreManagerReview({ chain, hrefFor, openLine, onOpenLine, person, admin, pagesFor, me }: ChainPageProps) {
  // #1465: every store the person manages (an administrator naming no one: every store), narrowed by the filter bar;
  // a manager of several stores sees them all until they choose one
  const mineAll = useMemo(() => reviewLines(chain, person, admin), [chain, person, admin])
  const filters = useFilters(mineAll, undefined, () => { setBoard(null); setOpenNodes(new Set()); setOpen(null) })
  const all = filters.lines
  const stores = useMemo(() => [...new Set(all.map(l => l.store))], [all])
  const STORE = stores.length === 1 ? stores[0] : ''
  const many = stores.length > 1
  const info = useMemo(() => chain.sections.filter(s => stores.includes(s.store)), [chain.sections, stores])
  const ids = useMemo(() => new Set(all.map(l => l.rowId)), [all])
  const mineIds = useMemo(() => new Set(mineAll.map(l => l.rowId)), [mineAll])
  // the store's Store Manager: the signed-in one, or the one an administrator views as; an administrator naming
  // nobody sees the one store's Store Manager today
  const manager = person ?? (admin && STORE ? chain.people.find(p => p.role === 'Store Manager' && p.places.some(x => x.store === STORE)) : undefined)
  const header = chainHeader(chain, manager?.name ?? (STORE ? 'Store Manager' : 'Every Store Manager'), 'Store Manager', STORE)
  // a button is drawn only where the rule says this person may (#1467), for each line's own store (shared/seat.ts)
  const may = (action: Action, l: Line) => can(storeSeat(me, person, chain.people, l.store), action, lineAt(l))
  // #1509: a total is theirs to change when every line under it is, at that level (shared/can.ts)
  const mayTotal = (level: Parameters<typeof roleForTotal>[1], ls: Line[]) => ls.length > 0 && ls.every(l => roleForTotal(storeSeat(me, person, chain.people, l.store), level, lineAt(l)) !== null)
  // every proposal the person may decide, read once; each figure below keeps to the lines the bar leaves
  const review = useChainReview(chain.proposals.filter(p => mineIds.has(p.line)), { chain, person: me?.id ?? '', role: 'Store Manager' })
  const storeStep = useMemo(() => storeStepOf(all), [all])
  const reasons = useReasons()
  const arriving = openLine ? all.find(l => l.rowId === openLine) : undefined

  const [screen, setScreen] = useView(SCREENS)
  // each view is a layout and what it opens on
  const layout = screen === 'board' ? 'section-board' : 'store'
  const tab = screen === 'approvals' || screen === 'help' ? screen : 'review'
  /** Back to a layout's review (from Approvals or Help: The Store), or to Approvals or Help. */
  const setTab = (t: 'review' | 'approvals' | 'help') => setScreen(t !== 'review' ? t : tab === 'review' ? screen : 'store')
  const [view, setView] = useState(MANAGER_VIEW)
  const [pivot, setPivot] = useState<Pivot>('layout')
  const [sort, setSort] = useState<SortKey>('aop')
  const [boardSort, setBoardSort] = useState<SortKey>('aop')
  const [board, setBoard] = useState<string | null>(arriving && layout === 'section-board' ? sectionKey(arriving) : null)
  // several stores: the store layout starts at the store
  const storeLayout = many ? [LEVEL.store, ...STORE_LAYOUT] : STORE_LAYOUT
  const [openNodes, setOpenNodes] = useState(() => new Set(arriving ? pathTo(arriving, storeLayout) : []))
  const [open, setOpenState] = useState<string | null>(arriving ? arriving.rowId : null)
  const [pline, setPline] = useState<string | null>(null)
  const [flash, setFlash] = useState<{ key: string; n: number } | null>(arriving ? { key: arriving.rowId, n: 0 } : null)
  const [help, setHelp] = useState<{ at: HelpTopic | null; from: string | null }>({ at: null, from: null })

  const levelsOf = (p: Pivot) => (p === 'layout' ? storeLayout : many ? [LEVEL.store, ...MERCHANDISE] : MERCHANDISE)
  const levels = levelsOf(pivot)
  const [lastScope, setLastScope] = useState<Scope[]>([])
  const scope = useScope(all, (next, lines) => {
    // a new choice turns the View to its hierarchy (prototype onScope); the tree opens to the scope (focusScope)
    const newest = next[next.length - 1]
    let p = pivot
    if (newest && !lastScope.some(s => s.kind === newest.kind && s.key === newest.key)) p = KINDS[newest.kind].tree === 'place' ? 'layout' : 'merch'
    setLastScope(next); setPivot(p); setBoard(null); setOpen(null); setPline(null); setTab('review')
    setOpenNodes(focusOpen(lines, levelsOf(p), next.length > 0))
  })
  const lines = scope.lines
  const secs = useMemo(() => sectionsOf(lines, info, !chain.real), [lines, info, chain.real])
  const secOf = (key: string) => secs.find(s => s.key === key)

  const setOpen = (k: string | null) => { setOpenState(k); onOpenLine(k && ids.has(k) ? k : null) }
  const setPivotOpen = (p: Pivot) => { setPivot(p); setOpenNodes(focusOpen(lines, levelsOf(p), scope.scope.length > 0)) }
  /** Open the way down to a subcategory and flash it (a queue chip, a proposal's name, Help's way back). */
  const jumpTo = (rowId: string) => {
    const l = all.find(x => x.rowId === rowId)
    if (!l) return
    setTab('review'); setHelp({ at: null, from: null })
    if (layout === 'section-board') setBoard(sectionKey(l))
    else { setPivot('layout'); setOpenNodes(s => new Set([...s, ...pathTo(l, storeLayout)])) }
    setOpen(l.rowId); setFlash(f => ({ key: l.rowId, n: (f?.n ?? 0) + 1 }))
  }
  // Help names the subcategory it came from; its way back opens it again
  const onHelp = (topic: HelpTopic, from: string) => { setTab('help'); setHelp({ at: topic, from: all.find(l => l.rowId === from)?.name ?? null }) }

  // ---- an opened subcategory: the Team Leader's proposal, the Store Manager's own change, questions ----
  const answer = (l: Line): ReactNode => {
    const p = review.proposalOf(l)
    return <Writes>
      {p && <><h4>{p.role}'s proposal</h4><ProposalCard p={p} line={l} actions={may('approve', l) || may('send_back', l) ? review.proposalActions : null}
        may={{ approve: may('approve', l), sendBack: may('send_back', l) }} hrefFor={hrefFor} title={false} /></>}
      {p?.state !== 'waiting' && may('change', l) && (
        <ChangeForm key={`${l.rowId}:${review.state.answers[l.rowId]?.value ?? ''}`} l={l} answer={review.state.answers[l.rowId]} month={header.month}
          onPropose={pr => review.actions.propose(l, pr)} onWithdraw={() => void review.actions.withdraw?.(l)} canAccept={false} modes={['month_value', 'month_percent', 'days']} aop
          title="Your own change" sendLabel="Save my change" doneWords="You set" doneTail="" />)}
      <Questions l={l} questions={review.state.questions.filter(q => q.line === l.rowId)} initial={header.person.slice(0, 1)} onAsk={may('ask', l) ? t => void review.actions.ask(l, t) : undefined} />
    </Writes>
  }

  // ---- the tiles: the store's totals and the Team Leaders' review ----
  const waitingHere = review.waitingIn(lines)
  const tiles = <KpiTiles total={combine(lines, -1)} header={header} approvedDelta={review.approvedDelta(lines)} valueOnly={multiCategory(lines)}
    extra={<Tile name="Team Leaders' review" value={`${fullyAnswered(secs)} of ${secs.length}`} testId="kpi-review"
      lines={['sections fully answered', <b>{waitingHere} {waitingHere === 1 ? 'proposal' : 'proposals'} waiting</b>]} />} />

  // ---- the store's table: floor › section, or division › subdivision › category ----
  const sectionLevel: Level = LEVEL.section
  const nodeSub = (n: TreeNode) => (n.level === sectionLevel.name ? sectionLine(secOf(sectionKey({ store: n.lines[0].store, section: n.label })) ?? { teamLeader: undefined, answered: null, lines: n.lines }) : undefined)
  const pivotChoice = <ToolbarChoice label="View" hover="Store layout: floor › section › subcategory. Merchandise: division › subdivision › category › subcategory"
    value={pivot} onChange={setPivotOpen} options={[{ value: 'layout', label: 'Store layout' }, { value: 'merch', label: 'Merchandise' }]} />
  const tree = (ls: Line[], lv: Level[], totalLabel: string, firstHeading?: string) => (
    <ReviewTree header={header} view={view} lines={ls} levels={lv} totalLabel={totalLabel} firstHeading={firstHeading}
      sort={sort} onSort={setSort} openNodes={openNodes} onToggleNode={id => setOpenNodes(s => toggle(s, id))}
      open={open} onOpen={setOpen} hrefFor={hrefFor} answer={answer} onHelp={onHelp} flash={flash}
      linePills={l => review.linePills(l, may('approve', l))} nodePills={n => nodeWaiting(review.waitingIn(n.lines), n.lines.some(l => may('approve', l)))} nodeSub={nodeSub} valueOnly={valueOnly} finalOf={review.finalOf}
      totals={review.totals(mayTotal, STORE ? { prefix: [['Store', STORE]], pagePath: [['Store', STORE]] } : {})} />
  )
  const storeTable = <>
    <ReviewToolbar value={view} onChange={setView} toggles={['measure', 'groups', 'shape']} lead={pivotChoice} wrap />
    <PartsLegend hint="Click a floor, section or category to open it; click a subcategory for how Feather Forecast built it." />
    <div data-testid="store-table">{tree(lines, levels, 'Store')}</div>
  </>

  // ---- proposals: the approvals table ----
  const mine = review.proposals.filter(p => lines.some(l => l.rowId === p.line))
  const lineOf = (rowId: string) => all.find(l => l.rowId === rowId)!
  const waiting = mine.filter(p => p.state === 'waiting')
  /** The number a proposal row shows: the approved one once decided, else the proposed one. */
  const shownOf = (p: ChainReview['proposals'][number]) => (p.state === 'approved' && p.final != null ? p.final : p.proposed)
  const ordered = [...waiting, ...mine.filter(p => p.state !== 'waiting')]
  const head = (text: string, i: number, last: boolean, kind: ColumnKind) => <th key={text} className={headCellClasses({ kind, first: i === 0, last })}>{text}</th>
  const HEADINGS: [string, ColumnKind][] = [['Subcategory', 'text'], ['Section · Sent by', 'text'], ['Feather Forecast', 'money'], ['Proposed', 'money'], ['Change', 'percent'], ['Last month (31-day rate)', 'money'], ['Last year', 'money'], ['AOP', 'money'], ['Reasons', 'text']]
  const approvalsTable = <>
    <p className="sm-hint">Click a proposal to see its subcategory and decide.</p>
    <div className="fr-scroll">
      <table className={cx(TABLE_CLASSES, 'sm-approvals')} data-testid="approvals-table">
        <thead><tr>{HEADINGS.map(([t, kind], i) => head(t, i, i === HEADINGS.length - 1, kind))}</tr></thead>
        <tbody>{ordered.map(p => {
          const l = lineOf(p.line), isOpen = pline === p.id, c = (first = false, last = false, className = '', kind: ColumnKind = 'text') => cellClasses({ kind, first, last, className })
          return (
            <Fragment key={p.id}>
              <tr className="group cursor-pointer" aria-selected={isOpen} data-key={p.id}
                onClick={e => { if ((e.target as HTMLElement).closest('a') && (e.metaKey || e.ctrlKey || e.shiftKey)) return; setPline(isOpen ? null : p.id) }}>
                <td className={c(true)}><span className="sm-name"><RecordLink table={LINE_TABLE} rowId={l.rowId} name={l.name} href={hrefFor(l)} onNavigate={() => {}} />{/* #1514: the row's own change, not its subcategory's newest */}{review.linePills(l, may('approve', l), p)}</span></td>
                {/* #1511: the sender on a line of its own; the label sizes itself to its box, so it is given the cell's width */}
                <td className={c(false, false, 'sm-by')}>{p.section}<div className="fr-dim">{p.byPerson ? <RowPersonLabel person={p.byPerson} className="w-full" /> : p.by}</div></td>
                <td className={c(false, false, '', 'money')}>{inr(p.forecast)}</td>
                <td className={c(false, false, 'font-semibold', 'money')}>{inr(shownOf(p))}</td>
                {/* #1511: the change the number in the column before makes: the approved one once decided */}
                <td className={c(false, false, shownOf(p) >= p.forecast ? 'text-positive' : 'text-negative', 'percent')}>{pc(shownOf(p), p.forecast)}</td>
                <td className={c(false, false, '', 'money')}>{inr(l.r31)}</td>
                <td className={c(false, false, '', 'money')}>{inr(l.ly)}</td>
                <td className={c(false, false, '', 'money')}>{inr(l.aop)}</td>
                <td className={c(false, true, 'sm-wrap')}><ReasonList codes={p.reasons} reasons={reasons} /></td>
              </tr>
              {isOpen && <tr><td colSpan={HEADINGS.length} className="sm-panelcell">
                <LinePanel item={l} header={header} storeStep={storeStep} aop onHelp={t => onHelp(t, l.rowId)} answer={answer(l)} />
              </td></tr>}
            </Fragment>)
        })}</tbody>
      </table>
      {!ordered.length && <p className="fr-dim">No proposals yet.</p>}
    </div>
  </>

  // ---- the Section Board: the queue, a tile per section, the chosen section's subcategories ----
  const sortChoice = <ToolbarChoice label="Sort" hover="The order of the sections: furthest behind AOP, biggest change on last year, or biggest first"
    value={boardSort} onChange={setBoardSort} options={[{ value: 'aop', label: 'Behind AOP' }, { value: 'ly', label: 'Gap to last year' }, { value: 'size', label: 'Size' }]} />
  const sectionTile = (s: SectionSummary) => {
    const w = review.waitingIn(s.lines), o = s.item, tone = aopTone(o), n = s.lines.length
    return (
      <button key={s.key} type="button" className="sm-tile" aria-pressed={board === s.key} data-n={s.name}
        onClick={() => { setBoard(board === s.key ? null : s.key); setOpen(null) }}>
        <span className="sm-tn">{s.name}</span>
        <span className="sm-tt">{s.teamLeader || 'No Team Leader'}</span>
        <span className="sm-tv"><b>{inr(o.fc)}</b><span className={aopText(o)}>{o.aop ? `${Math.round(o.fc / o.aop * 100)}% of AOP` : 'no AOP'}</span></span>
        <span className="sm-meter" title="Feather Forecast against AOP; the mark is 100%"><i data-tone={tone} style={{ width: `${meterWidth(o)}%` }} /></span>
        <span className="sm-tt">Gap <span className={aopText(o)}>{o.aop ? inr(o.fc - o.aop) : '—'}</span> · {pc(o.fc, o.ly)} on last year</span>
        <span className="sm-tp">
          {w > 0 && <StatusPill tone="caution" className="fr-pill">{w} waiting for you</StatusPill>}
          {s.answered == null ? null : s.answered === n ? <StatusPill tone="positive" className="fr-pill">Answered</StatusPill> : <StatusPill tone="neutral" className="fr-pill">{s.answered} of {n}</StatusPill>}
        </span>
      </button>)
  }
  const chosen = board ? secOf(board) : undefined
  const sectionBoard = <>
    <div className="sm-queue" data-testid="waiting-queue"><b>Waiting for you ({waiting.length})</b>
      {waiting.length ? waiting.map(p => <ChipButton key={p.id} onClick={() => jumpTo(p.line)}>{lineOf(p.line).name} · {inr(p.forecast)} → {inr(p.proposed)}</ChipButton>)
        : <span className="fr-dim">nothing waiting</span>}</div>
    <ReviewToolbar value={view} onChange={setView} toggles={['measure', 'groups', 'shape']} lead={sortChoice} wrap />
    <div className="sm-board" data-testid="section-board">{boardOrder(secs, boardSort).map(sectionTile)}</div>
    {chosen
      ? <>
        <h2 className="fr-sec">{chosen.name} <span className="fr-dim">{sectionLine(chosen)}</span></h2>
        <PartsLegend hint="Click a subcategory for how Feather Forecast built it." />
        {tree(chosen.lines, [], 'Section', 'Subcategory')}
      </>
      : <p className="sm-empty">Choose a section to see its subcategories.</p>}
  </>

  const helpTab = <HelpTab header={header} lines={all} storeStep={storeStep} at={help.at} from={help.from} managers
    onBack={name => { const l = all.find(x => x.name === name); if (l) jumpTo(l.rowId) }}
    intro={<><h3>{many ? 'Your stores' : 'Your store'}, {header.month.name}</h3><p>You see every section of {STORE || `${stores.length} stores`}. Each section is a Team Leader's area. Team Leaders accept Feather Forecast subcategory by subcategory, or propose a change with reasons; their proposals wait here for you. Approve one, edit its number and approve, or send it back with a reason. The store total is always shown against AOP, the plan you have to catch up to.</p></>} />

  const views = [
    { id: 'store', label: 'The Store', content: screen === 'store' && <>{tiles}{storeTable}</> },
    { id: 'approvals', label: `Approvals (${waiting.length})`, content: screen === 'approvals' && <>{tiles}{approvalsTable}</> },
    { id: 'board', label: 'Section Board', content: screen === 'board' && <>{tiles}{sectionBoard}</> },
    { id: 'help', label: 'Help', content: helpTab },
  ]

  // the title names the one store, or how many the bar leaves and what it has chosen
  const regions = [...new Set(all.map(l => l.region).filter(Boolean))]
  const title = STORE ? `${STORE} · ${all[0]?.storeName ?? ''} · ${header.month.label}`
    : `${chosenWords(filters) || (stores.length ? `${stores.length} stores` : 'No stores')} · ${header.month.label}`
  return (
    <ReviewFrame testId="store-manager-review" problem={review.problem} title={title}
      status={`${header.person} · ${header.role}${many ? ` · ${stores.length} stores` : ''} · sales to ${header.cutOff} · before tax`}
      all={all} scope={scope} kinds={many ? KINDS_MANY : KINDS_ONE} views={views} view={screen} filters={filters}
      links={STORE ? pagesFor?.({ store: STORE }) : regions.length === 1 ? pagesFor?.({ region: regions[0] }) : undefined}
      onView={v => { setScreen(v); setOpen(null); if (v !== 'help') setHelp({ at: null, from: null }) }} />
  )
}
