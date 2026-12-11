// The Team Leader review (#1419), faithful to the prototype agreed on 27-Nov-2026 (data-warehouse #4935, spec
// TL-1..TL-35). It draws one section's subcategories for one Run, from the shared review parts (src/shared);
// what it shows besides the Run (answers, questions) and what it asks to be done come in as `state` and
// `actions`, so the same screen runs on a story's memory or on the app's tables.
import { useMemo, useState, type ReactNode } from 'react'
import { Chip, ChipButton, Notice, PageHeader, RecordLink, StatusPill } from '@featherbase/shop-floor'
import { PlaceTitle } from '../shared/records'
import { byGapToLastYear, combine, groupsOf, inr, matches, type Group, type HelpTopic, type Line } from '../shared/model'
import { SubcategorySearch } from '../shared/SubcategorySearch'
import { agreedNumber, type Header, type ReviewActions, type ReviewState } from '../shared/review'
import { DEFAULT_VIEW, PartsLegend, ReviewToolbar, type ViewChoices } from '../shared/ReviewToolbar'
import { MeasureTable, type TableRow } from '../shared/MeasureTable'
import { Hint } from '@featherbase/shop-floor'
import { LinePanel } from '../shared/LinePanel'
import { ChangeForm } from '../shared/ChangeForm'
import { MyQuestions, Questions } from '../shared/Questions'
import { HelpTab } from '../shared/Help'
import { ShortOfStock } from '../shared/PriceBands'
import '../shared/forecasting.css'
import { Writes } from '@featherbase/shop-floor'
import { TotalChangeForm } from '../shared/TotalChangeForm'
import { MERCHANDISE, headingOf, pathTo, treeOf, type TreeNode } from '../shared/levels'
import { batchIdOf, type TotalLevel, type TotalPath } from '../shared/totals'

const groupKey = (g: Group) => `group:${g.category}:${g.index}`
/** RB, 09-Dec-2026: My Section drills LOB › Main Category › Category › Subcategory (the business tree's Division ›
 *  Subdivision › Category, levels.ts MERCHANDISE), and the section's own people change a total at each of them. */
export const SECTION_LEVELS = MERCHANDISE
const WORDS: Record<string, string> = { Division: 'LOB', Subdivision: 'Main Category' }
/** How a level reads on My Section: LOB and Main Category, the business's own words. */
export const levelWord = (level: string) => WORDS[level] ?? level
/** The batch path of a node's total on one section's page: the store, the section and the node's own level (names
 *  are unique at their level); without the section when the batch id would be too long to save. */
export function sectionTotalPath(store: string, section: string, level: string, label: string): TotalPath {
  const full: TotalPath = [['Store', store], ['Section', section], [level, label]]
  try { batchIdOf(full, 'x'.repeat(16)); return full } catch { return [['Store', store], [level, label]] }
}

export function TeamLeaderReview({ header, lines, storeStep, state, actions, final = false, hrefFor, openLine: initialLine, openBand, onOpenLine, switcher, totalLevels = [] }: {
  header: Header
  lines: Line[]
  /** The store's usual December rise, for a group's sentences (a subcategory has its own). */
  storeStep: number
  state: ReviewState
  /** What the reader may do on a line; none for someone who only looks (not this section's Team Leader): the
   *  figures show, and no answer or question is offered that the server would refuse. */
  actions?: ReviewActions
  /** The viewer's change is final at once (a Store Manager on a section's page, #1467), not sent for approval. */
  final?: boolean
  /** Where a subcategory opens on its own (its RecordLink): this screen with it open. */
  hrefFor: (line: Line) => string
  /** A subcategory to open on arrival (a link to it, or a jump from My questions). */
  openLine?: string | null
  /** The price band to open under it on arrival (a Needs Your Attention finding). */
  openBand?: string | null
  onOpenLine?: (line: string | null) => void
  /** A way to another section, in the header (the app's SectionSwitcher); none in the story. */
  switcher?: ReactNode
  /** The levels whose totals the viewer changes here (shared/can.ts mayChangeTotal); none, no Change total. */
  totalLevels?: readonly TotalLevel[]
}) {
  const [view, setView] = useState<ViewChoices>(DEFAULT_VIEW)
  const [tab, setTab] = useState('review')
  const [query, setQuery] = useState('')
  const [open, setOpenState] = useState<string | null>(initialLine ?? null)
  const [band, setBand] = useState<string | null>(initialLine ? openBand ?? null : null)
  const [help, setHelp] = useState<{ at: HelpTopic | null; from: string | null }>({ at: null, from: null })
  const [flash, setFlash] = useState<{ key: string; n: number } | null>(initialLine ? { key: initialLine, n: 0 } : null)

  const section = useMemo(() => combine(lines, -1, 'Section'), [lines])
  const isLine = (key: string | null) => Boolean(key && lines.some(l => l.name === key))
  // the tree's open nodes: on arrival, the way down to the subcategory opened
  const pathOf = (name: string) => { const l = lines.find(x => x.name === name); return l ? pathTo(l, SECTION_LEVELS) : [] }
  const [openNodes, setOpenNodes] = useState<Set<string>>(() => new Set(initialLine ? pathOf(initialLine) : []))
  const toggleNode = (id: string) => setOpenNodes(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const setOpen = (key: string | null) => {
    setOpenState(key)
    setBand(null)
    onOpenLine?.(isLine(key) ? key : null)
    if (key && isLine(key)) void actions?.seen(key)
  }
  const jumpTo = (name: string) => {
    setTab('review'); setHelp({ at: null, from: null })
    setOpenNodes(s => new Set([...s, ...pathOf(name)]))
    setOpen(name); setFlash(f => ({ key: name, n: (f?.n ?? 0) + 1 }))
  }

  const pills = (name: string) => {
    const a = state.answers[name], qs = state.questions.filter(q => q.line === name), out: ReactNode[] = []
    const m = state.moved?.[name]
    if (m && !a) out.push(<Hint key="m" text={`Your answer was given when Feather Forecast was ${inr(m.from)}; it is now ${inr(m.to)}.`}><StatusPill tone="caution" className="fr-pill">Feather Forecast moved: answer again</StatusPill></Hint>)
    if (a?.status === 'accepted') out.push(<StatusPill key="a" tone="positive" className="fr-pill">Accepted</StatusPill>)
    // #1511: the Store Manager's decision on the change sent
    const d = a?.status === 'change_proposed' ? a.decision : undefined
    if (d) out.push(d.state === 'sent_back' ? <StatusPill key="d" tone="caution" className="fr-pill">Sent back</StatusPill>
      : <StatusPill key="d" tone="positive" className="fr-pill">{d.state === 'replaced' ? 'Approved, own number' : 'Approved'}</StatusPill>)
    if (qs.some(q => !q.answer)) out.push(<StatusPill key="q" tone="caution" className="fr-pill">Question open</StatusPill>)
    else if (qs.some(q => q.answer && !q.seen)) out.push(<StatusPill key="n" tone="neutral" className="fr-pill">New answer</StatusPill>)
    return out
  }
  // #1500 D14, #1511: the line's agreed number on this page: the viewer's own change (or the Store Manager's number in
  // its place), else Feather Forecast
  const finalOf = (l: Line) => agreedNumber(l.fc, state.answers[l.name])
  const lineRow = (l: Line, depth: number, groups: Group[], look: TableRow['look'] = []): TableRow => {
    const g = view.groups === 'off' ? groups.find(x => x.members.some(m => m.name === l.name)) : undefined
    return {
      key: l.name, item: l, look, depth,
      label: <>
        {g && <Hint text={`In group ${g.index + 1}: ${g.members.map(m => m.name).join(', ')}`}><Chip hue="violet" compact>G{g.index + 1}</Chip></Hint>}
        <RecordLink table="forecasting.forecast_line_month" rowId={l.rowId} name={l.name} href={hrefFor(l)} onNavigate={() => {}} />
      </>,
      after: pills(l.name),
    }
  }
  const groupRow = (g: Group, depth: number, look: TableRow['look']): TableRow => ({
    key: groupKey(g), dataName: g.name, item: g, look, depth,
    label: <><Chip hue="violet" compact>Group {g.index + 1}</Chip><b>{g.name}</b></>,
    note: look?.includes('head') ? 'Moved in opposite directions' : undefined,
  })

  // the search narrows the table: a subcategory shows when it matches; a group when any of its members does
  const searching = query.trim() !== ''
  const hit = (l: Line) => matches(l, query)
  const shown = (g: Group) => g.members.some(hit)
  /** One category's subcategories under its node, in the Groups view picked (groups form within a category). */
  const leaves = (ls: Line[], depth: number): TableRow[] => {
    const out: TableRow[] = []
    const groups = groupsOf(ls)
    const groupOf = (name: string) => groups.find(g => g.members.some(m => m.name === name))
    const loose = ls.filter(l => (view.groups === 'off' || !groupOf(l.name)) && hit(l))
    if (view.groups === 'band') {
      for (const g of groups.filter(shown)) { out.push(groupRow(g, depth, ['band', 'head'])); g.members.forEach(m => out.push(lineRow(m, depth, groups, ['band', 'member']))) }
      byGapToLastYear(loose).forEach(l => out.push(lineRow(l, depth, groups)))
    } else if (view.groups === 'one') {
      for (const it of byGapToLastYear<Line | Group>([...groups.filter(shown), ...loose])) {
        if (!('members' in it)) { out.push(lineRow(it, depth, groups)); continue }
        out.push(groupRow(it, depth, ['band']))
        // the group stays open while one of its subcategories is open, and opens to show the ones a search matches
        if (open === groupKey(it) || it.members.some(m => m.name === open) || searching)
          it.members.filter(m => !searching || hit(m) || open === groupKey(it)).forEach(m => out.push(lineRow(m, depth, groups, ['band', 'member'])))
      }
    } else byGapToLastYear(loose).forEach(l => out.push(lineRow(l, depth, groups)))
    return out
  }

  // RB, 09-Dec-2026: LOB › Main Category › Category › Subcategory, each node with its own Change total
  const [changing, setChanging] = useState<string | null>(null)
  const [saved, setSaved] = useState<{ at: string; text: string } | null>(null)
  const tree = useMemo(() => treeOf(lines, SECTION_LEVELS), [lines])
  const nodeParts = (n: TreeNode): Pick<TableRow, 'after' | 'extra'> => {
    const level = n.level as TotalLevel
    const done = saved?.at === n.id ? <Notice tone="positive">{saved.text}</Notice> : undefined
    if (!actions?.proposeTotal || !totalLevels.includes(level)) return { extra: done }
    const path = sectionTotalPath(header.store, header.section, level, n.label)
    const propose = actions.proposeTotal
    return {
      after: <Writes><span className="fr-total-act"><ChipButton aria-expanded={changing === n.id}
        onClick={e => { e.stopPropagation(); setSaved(null); setChanging(changing === n.id ? null : n.id) }}>Change total</ChipButton></span></Writes>,
      extra: changing === n.id ? <Writes><TotalChangeForm path={path} lines={n.lines} finalOf={finalOf} hrefFor={hrefFor} aop={view.aop} wordFor={levelWord}
        onSave={async c => {
          await propose(c)
          setChanging(null)
          setSaved({ at: n.id, text: `${levelWord(level)} ${n.label}: the change to ${c.items.length} ${c.items.length === 1 ? 'subcategory' : 'subcategories'} ${final ? 'is saved' : 'is sent to the Store Manager'}.` })
        }} onCancel={() => setChanging(null)} /></Writes> : done,
    }
  }
  const rows: TableRow[] = []
  const walk = (nodes: TreeNode[]) => {
    for (const n of nodes) {
      if (searching && !n.lines.some(hit)) continue
      // a search opens every node it finds a subcategory under
      const expanded = searching || openNodes.has(n.id)
      rows.push({ key: `node:${n.id}`, dataName: n.label, item: n.item, depth: n.depth, expanded, onClick: () => toggleNode(n.id),
        label: <b>{n.label}</b>, sub: <span className="fr-dim">{levelWord(n.level)}</span>, ...nodeParts(n) })
      if (!expanded) continue
      if (n.children.length) walk(n.children)
      else rows.push(...leaves(n.lines, n.depth + 1))
    }
  }
  walk(tree)

  const panel = (row: TableRow, width: number | undefined) => {
    const l = row.item
    const own = 'members' in l ? null : l
    return (
      <LinePanel item={l} header={header} storeStep={storeStep} aop={view.aop} width={width} band={band} onBand={setBand}
        onHelp={topic => { setTab('help'); setHelp({ at: topic, from: row.key }) }}
        answer={own && (actions ? <Writes>
          <ChangeForm key={`${own.rowId}:${state.answers[own.name]?.status ?? ''}`} l={own} answer={state.answers[own.name]} month={header.month}
            onAccept={() => { void actions.accept(own); setOpen(null) }} onPropose={async p => { await actions.propose(own, p); setOpen(null) }}
            onWithdraw={() => { void actions.accept(own); setOpen(null) }}
            {...(final ? { sendLabel: 'Save my change', doneWords: 'You set', doneTail: '' } : {})} />
          <Questions l={own} questions={state.questions.filter(q => q.line === own.name)} initial={header.person.slice(0, 1)} onAsk={text => void actions.ask(own, text)} />
        </Writes> : <p className="fr-dim" data-testid="look-only">Only this section's own people and its Store Manager answer its subcategories. You can look, and change your own subcategories from your own review.</p>)} />
    )
  }

  const review = (
    <div className="fr">
      <ReviewToolbar value={view} onChange={setView} />
      <ShortOfStock lines={lines} header={header} onOpen={(name, b) => { jumpTo(name); setBand(b) }} />
      <PartsLegend />
      <MeasureTable header={header} view={view} rows={rows} total={section} firstHeading={headingOf(SECTION_LEVELS).replace('Division', 'LOB').replace('Subdivision', 'Main Category')} open={open} onToggle={setOpen} panel={panel} flash={flash} finalOf={finalOf} />
    </div>
  )

  return (
    <div className="fr flex flex-col" data-testid="team-leader-review">
      <PageHeader title={<PlaceTitle store={header.store} section={header.section} rest={header.month.label} />}
        status={`${header.person} · ${header.role} · sales to ${header.cutOff} · before tax`}
        actions={<>{switcher}{/* someone who only looks asks nothing here, so has no questions to list (#1467) */}
          {actions && <MyQuestions questions={state.questions} lines={lines} hrefFor={hrefFor} onJump={jumpTo} />}</>} />
      <div className="mt-4"><SubcategorySearch lines={lines} query={query} onOpen={jumpTo}
        onQuery={q => { setQuery(q); if (q) { setTab('review'); setHelp({ at: null, from: null }) } }} /></div>
      {/* one underlined tab row, Help last (the prototype's; the same on every forecasting page) */}
      <div className="fr-tabs mt-4" role="tablist" aria-label="Review sections">
        {[['review', 'Review'], ['help', 'Help']].map(([id, label]) => (
          <button key={id} type="button" role="tab" id={`fr-tab-${id}`} aria-controls={`fr-panel-${id}`} aria-selected={tab === id}
            onClick={() => { setTab(id); if (id === 'review') setHelp({ at: null, from: null }) }}>{label}</button>))}
      </div>
      <div className="fr-tabpanel" role="tabpanel" id="fr-panel-review" aria-labelledby="fr-tab-review" hidden={tab !== 'review'}>{review}</div>
      <div className="fr-tabpanel" role="tabpanel" id="fr-panel-help" aria-labelledby="fr-tab-help" hidden={tab !== 'help'}>
        <HelpTab header={header} lines={lines} storeStep={storeStep} at={help.at} from={help.from} onBack={jumpTo} /></div>
    </div>
  )
}
