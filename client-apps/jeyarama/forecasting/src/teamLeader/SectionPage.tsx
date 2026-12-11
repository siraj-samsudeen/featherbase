// My Section (#1419): the Team Leader review of the viewer's own section, on the app's tables. The line open
// is kept in the address (?line=), so a link to a line, or a Comment's "take me to the place", opens it here; a
// Needs Your Attention finding links with #open=<subcategory>&band=<price band>.
import { useCallback, useEffect, useState } from 'react'
import { Button, Card, EmptyState, RecordPagesProvider, Skeleton } from '@featherbase/shop-floor'
import { liveActions, loadSection, loadState, loadStore, type Section, type SectionSummary, type StoreSummary, type Viewer } from './live'
import { SectionSwitcher } from './SectionSwitcher'
import { storeStepOf } from '../shared/model'
import { SECTION_LEVELS, TeamLeaderReview } from './TeamLeaderReview'
import type { TotalLevel } from '../shared/totals'
import { useMe } from '../shared/useMe'
import { changeGoes, mayChangeTotal, roleFor, type LineAt } from '../shared/can'
import { sectionActor } from '../shared/seat'

/** Where the section's lines sit, as the rule reads it: this store, this Section row. */
const sectionLine = (s: Section): LineAt => ({ store: s.header.store, section: s.org.sections.find(x => x.name === s.header.section)?.id ?? null, head: null })

export function SectionPage({ viewer, month, href, sectionHref, storeHref }: {
  viewer: Viewer; href: (line: string) => string
  /** The month to review (YYYY-MM, from the address): that month's Run; none for the newest. */
  month?: string | null
  /** Where another section of the store opens, for the switcher; none for a Team Leader on their own section. */
  sectionHref?: (store: string, s: SectionSummary) => string
  storeHref?: (store: string) => string
}) {
  const [section, setSection] = useState<Section | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  // who is signed in (#1467): the section's own people and its Store Manager answer its lines, each as themselves;
  // an administrator views the page as its Team Leader; anyone else looks
  const me = useMe()
  const load = useCallback(async () => {
    if (me === undefined) return
    try {
      const s = await loadSection(viewer, month)
      // someone who answers here speaks as themselves, in their own job; their own rows are the ones they created (#1498)
      const role = s && me && !me.admin ? roleFor(me.person, 'change', sectionLine(s), 'section') : null
      if (s && role && me?.names[0]) {
        s.header = { ...s.header, person: me.names[0], role }
        s.state = await loadState(s.run, s.storeCode, me.id, s.lines)
      }
      setSection(s); setFailed(false)
    } catch { setFailed(true) }
  }, [viewer.name, viewer.place, viewer.role, month, me])
  useEffect(() => { setSection(undefined); void load() }, [load])
  const [store, setStore] = useState<StoreSummary | null>(null)
  useEffect(() => { if (sectionHref) loadStore(viewer.place.split(' · ')[0]).then(setStore, () => setStore(null)) }, [viewer.place, sectionHref])
  const refresh = useCallback(async () => {
    if (!section) return
    const state = await loadState(section.run, section.storeCode, me?.id ?? '', section.lines)
    setSection(s => (s ? { ...s, state } : s))
  }, [section, me])

  if (failed) return <Card><EmptyState title="This page couldn't load" body="Check your connection and try again." action={<Button onClick={() => void load()}>Try again</Button>} /></Card>
  if (section === undefined) return <Skeleton label="Opening your section" lines={8} />
  if (!section) return <Card><EmptyState title="No section to review yet"
    body={viewer.place.includes(' · ') ? `Feather Forecast's next official Run for ${viewer.place} is not loaded yet. It opens here once it is.` : `${viewer.name} reviews ${viewer.place}, not one section. My Section is the Team Leader's review.`} /></Card>

  // a line opens from ?line=, or from #open=<subcategory>&band=<price band> (a Needs Your Attention finding)
  const hash = new URLSearchParams(window.location.hash.slice(1))
  const line = hash.get('open') ?? new URLSearchParams(window.location.search).get('line')
  const band = hash.get('open') ? hash.get('band') : null
  const byRow = new Map(section.lines.map(l => [l.rowId, l.name]))
  // one rule for the buttons, the server's own (shared/can.ts): a section's lines are all in that section
  const at = section.org.sections.find(s => s.name === section.header.section)
  const actor = sectionActor(me, section.header.store, at)
  const goes = changeGoes(actor, sectionLine(section), 'section')
  // the totals the rule lets the viewer change here: LOB, Main Category and Category for the section's own people (RB, 09-Dec-2026)
  const totalLevels = goes == null ? [] : SECTION_LEVELS.map(lv => lv.name as TotalLevel).filter(lv => mayChangeTotal(actor, lv, [sectionLine(section)]))
  const totals = totalLevels.length > 0
  return (
    <RecordPagesProvider pageFor={(table, rowId) => (table === 'forecasting.forecast_line_month' && byRow.has(rowId) ? href(byRow.get(rowId)!) : undefined)}>
      <TeamLeaderReview header={section.header} lines={section.lines} storeStep={storeStepOf(section.lines)} state={section.state}
        actions={goes ? liveActions(section, me?.id ?? '', () => void refresh(), { totals }) : undefined} final={goes === 'final'} hrefFor={l => href(l.name)} totalLevels={totalLevels}
        switcher={store && sectionHref && storeHref ? <SectionSwitcher store={store.store} current={section.header.section} sections={store.sections}
          href={s => sectionHref(store.store, s)} storeHref={storeHref(store.store)} /> : undefined}
        openLine={line && section.lines.some(l => l.name === line) ? line : null} openBand={band}
        onOpenLine={name => {
          const q = new URLSearchParams(window.location.search)
          if (name) q.set('line', name); else q.delete('line')
          history.replaceState(null, '', `?${q}`)
        }} />
    </RecordPagesProvider>
  )
}
