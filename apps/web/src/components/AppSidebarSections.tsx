import { useEffect, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SIDEBAR_ROWS_EVENT, SIDEBAR_ROWS_GLOBAL, isSidebarAddress, mergeSidebarSections, namesDefaultPiece, type SidebarItem, type SidebarRows, type SidebarSection } from 'shared'
import { List } from '@featherbase/shop-floor'
import { fetchAppCatalog } from '../lib/app-catalog'
import { getSessionUser } from '../lib/api'
import { rememberRows, rememberedRows } from '../lib/frame-memory'
import { SIDEBAR_ICON } from '../lib/app-icons'
import { useAppVisits } from '../lib/app-visits'
import { SidebarSections, type ShownItem, type ShownSection } from './SidebarSections'

// #1385 (slice 4): an app's own sections in its sidebar: the ones its manifest
// declares (from the catalog, addresses under its root), filled and followed by
// the rows its one runtime call gives (setSidebarRows), drawn by the platform.

type RowsWindow = Window & { [SIDEBAR_ROWS_GLOBAL]?: SidebarRows }

/** The rows the app gave last, followed as it gives new ones. */
export function useAppSidebarRows(): SidebarRows | undefined {
  return useSyncExternalStore(
    (changed) => {
      window.addEventListener(SIDEBAR_ROWS_EVENT, changed)
      return () => window.removeEventListener(SIDEBAR_ROWS_EVENT, changed)
    },
    () => (window as RowsWindow)[SIDEBAR_ROWS_GLOBAL],
  )
}

/** The page's whole address, followed as the app moves it by hash or history. */
function usePageHref(): string {
  const [href, setHref] = useState(window.location.href)
  useEffect(() => {
    const follow = () => setHref(window.location.href)
    window.addEventListener('hashchange', follow)
    window.addEventListener('popstate', follow)
    return () => {
      window.removeEventListener('hashchange', follow)
      window.removeEventListener('popstate', follow)
    }
  }, [])
  return href
}

const resolved = (address: string) => new URL(address, window.location.href).href

/** Only what the platform may draw: a row goes somewhere on this site, under words that are not a default piece's. */
function drawable(section: SidebarSection): SidebarSection {
  const ok = (row: { label: string; address: string }) => isSidebarAddress(row.address) && !namesDefaultPiece(row.label)
  return {
    ...section,
    items: section.items.filter(ok).map((item) => (item.children ? { ...item, children: item.children.filter(ok) } : item)),
  }
}

/** The app's sections as the sidebar draws them, with the open rows marked: those the app names, or else the one
 *  whose address is the page's own. */
export function shownAppSections(declared: readonly SidebarSection[], rows: SidebarRows | undefined, here: string): ShownSection[] {
  const sections = mergeSidebarSections(declared, rows?.sections ?? []).map(drawable)
  const named = rows?.current === undefined ? [] : [rows.current].flat()
  const open = new Set(named.length ? named.map(resolved) : [here])
  const show = (item: SidebarItem): ShownItem => ({
    label: item.label,
    address: item.address,
    icon: SIDEBAR_ICON[item.icon] ?? List,
    ...(item.count !== undefined && { count: item.count }),
    ...(item.initials && { initials: true }),
    ...(item.id && { id: item.id }),
    current: open.has(resolved(item.address)),
    ...(item.children && { children: item.children.map((child) => ({ ...child, current: open.has(resolved(child.address)) })) }),
  })
  return sections.map((section, i) => ({
    id: section.id,
    first: i === 0,
    ...(section.title && { title: section.title }),
    ...(section.icon && { fold: SIDEBAR_ICON[section.icon] ?? List }),
    items: section.items.map(show),
  }))
}

const warned = new Set<string>()

/** Slice 5 (developer experience): an app that declares sections and gives a runtime section of another id is
 *  told once in the console, since a typo in an id otherwise becomes a silent extra section. */
function warnUnknownSections(app: string, declared: readonly SidebarSection[], given: SidebarRows | undefined) {
  if (!declared.length || !given) return
  const known = new Set(declared.map((section) => section.id))
  for (const { id } of given.sections) {
    if (known.has(id) || warned.has(`${app}:${id}`)) continue
    warned.add(`${app}:${id}`)
    console.warn(`Featherbase: ${app} gave the sidebar section "${id}" at run time, which no section its manifest declares has; it is drawn after them. Declared: ${[...known].join(', ')}.`)
  }
}

/** The row open now, the deepest one: a nested row before the row it is under. */
export function openRow(sections: readonly ShownSection[]): { label: string; address: string } | undefined {
  for (const { items } of sections) {
    for (const item of items) {
      const child = item.children?.find((row) => row.current)
      if (child ?? item.current) return child ?? item
    }
  }
}

export function AppSidebarSections({ app, title = app }: { app: string; title?: string }) {
  const catalog = useQuery({ queryKey: ['app-catalog'], queryFn: fetchAppCatalog })
  const declared = catalog.data?.find((entry) => entry.name === app)?.sidebar ?? []
  const given = useAppSidebarRows()
  // #1385 (slice 5): until the app gives its rows on this page, the ones it gave last in this tab.
  const user = getSessionUser()?.row_id
  useEffect(() => { if (given) rememberRows(user, app, given) }, [given, user, app])
  const rows = given ?? rememberedRows(user, app)
  useEffect(() => warnUnknownSections(app, declared, given), [app, declared, given])
  const here = usePageHref()
  // #1549: the page open now is a recent place. Read from the rows the app gave on this page (never the ones
  // remembered from the last), once its declared rows are known.
  useAppVisits({ name: app, title }, catalog.data ? openRow(shownAppSections(declared, given, here)) : undefined)
  return <SidebarSections sections={shownAppSections(declared, rows, here)} links="page" />
}
