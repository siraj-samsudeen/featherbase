import { useEffect, useRef } from 'react'
import { FEATHERBASE_ADMIN_DESTINATION } from 'shared'
import { getSessionUser } from './api'
import { recordAction, type RecentAction } from './recents'

// #1549: what a person opens inside an app is a recent place, with nothing
// declared by the app. The platform's bar already knows two things on an app's
// page: the sidebar row that is open now, and every record link (RecordLink
// writes its Table and row on the link). The first is a page, the second a
// record under the identity the Admin gives it, so a record has one entry and
// reopens where it was last opened.

/** An address on this site as a recent's path: the same words for the same place, wherever it was written from. */
function sitePath(address: string): string | undefined {
  const url = new URL(address, window.location.href)
  return url.origin === window.location.origin ? url.pathname + url.search + url.hash : undefined
}

/** The app page a sidebar row names: the row's words, the app's title, the row's address. */
export function appPageAction(app: { title: string }, row: { label: string; address: string }): RecentAction | null {
  const path = sitePath(row.address)
  return path ? { kind: 'page', key: `page:${path}`, label: row.label, sub: app.title, path } : null
}

/** The record a clicked link opens on the app's own page. A link to the Admin is the Admin's to record, and
 *  one to another app is that app's page once it loads. */
export function recordLinkAction(app: { name: string }, link: { table?: string; row?: string; href: string }): RecentAction | null {
  const path = sitePath(link.href)
  if (!link.table || !link.row || !path) return null
  const root = `/${app.name}`
  if (path.startsWith(FEATHERBASE_ADMIN_DESTINATION.href) || !(path === root || ['/', '?', '#'].includes(path.charAt(root.length)) && path.startsWith(root))) return null
  return { kind: 'row', key: `row:${link.table}/${link.row}`, label: link.row, sub: link.table, path }
}

/** Tell every list of recents on the page (the sidebar's, the command bar's) to read again. */
const announce = () => window.dispatchEvent(new Event('navigation-history-updated'))

/** Record the app's open page, each time it changes, and each record link clicked on the page. */
export function useAppVisits(app: { name: string; title: string }, open: { label: string; address: string } | undefined): void {
  const user = getSessionUser()?.row_id
  const page = open ? appPageAction(app, open) : null
  // One visit per move: StrictMode runs the effect twice for the same page.
  const recorded = useRef<string | null>(null)
  useEffect(() => {
    if (!user || !page) {
      recorded.current = null
      return
    }
    const id = `${user}\u0000${page.key}`
    if (recorded.current === id) return
    recorded.current = id
    recordAction(user, page)
    announce()
  }, [user, page?.key]) // eslint-disable-line react-hooks/exhaustive-deps -- the row's words ride with its address

  useEffect(() => {
    if (!user) return
    const clicked = (event: MouseEvent) => {
      if (event.button !== 0) return
      const link = event.composedPath().find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement && el.dataset.recordLink === 'link')
      if (!link) return
      const action = recordLinkAction(app, { table: link.dataset.table, row: link.dataset.row, href: link.href })
      if (!action) return
      recordAction(user, action)
      announce()
    }
    // Capture: the page may stop the click on its way up (a single-page app opening the record in place).
    document.addEventListener('click', clicked, true)
    return () => document.removeEventListener('click', clicked, true)
  }, [user, app.name]) // eslint-disable-line react-hooks/exhaustive-deps -- an app's name is its identity
}
