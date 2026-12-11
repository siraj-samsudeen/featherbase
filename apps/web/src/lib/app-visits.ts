import { useEffect, useRef } from 'react'
import { FEATHERBASE_ADMIN_DESTINATION } from 'shared'
import { getSessionUser } from './api'
import { recordAction, type RecentAction } from './recents'
import { sidebarWords } from './sidebar-rail'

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

/**
 * The app page the open sidebar rows name. Usually one row is open. Where the app marks several (Tickets' view
 * and the type chosen in it), the page is all of them: their words together, at the address of the one that
 * is the page's own, else of the last. Its identity is the app and those words, not the address, which an
 * app may rewrite as its pickers move (a Dash report keeps the store and month chosen).
 */
export function appPageAction(app: { name: string; title: string }, open: readonly { label: string; address: string }[]): RecentAction | null {
  if (open.length === 0) return null
  const here = sitePath(window.location.href)
  const paths = open.map((row) => sitePath(row.address))
  const path = paths.find((at) => at === here) ?? paths[paths.length - 1]
  if (!path) return null
  const words = open.map((row) => sidebarWords(row.label))
  return { kind: 'page', key: `page:/${app.name}/|${words.join('|')}`, label: words.join(' \u00b7 '), sub: app.title, path }
}

/** The record a clicked link opens on the app's own page. A link to the Admin is the Admin's to record, and
 *  one to another app is that app's page once it loads. `name`: the words the link showed, kept as the
 *  record's label for a reader the server gives no title. */
export function recordLinkAction(app: { name: string }, link: { table?: string; row?: string; href: string; name?: string }): RecentAction | null {
  const path = sitePath(link.href)
  if (!link.table || !link.row || !path) return null
  const root = `/${app.name}`
  if (path.startsWith(FEATHERBASE_ADMIN_DESTINATION.href) || !(path === root || ['/', '?', '#'].includes(path.charAt(root.length)) && path.startsWith(root))) return null
  return { kind: 'row', key: `row:${link.table}/${link.row}`, label: link.name?.trim() || link.row, sub: link.table, path }
}

/** Tell every list of recents on the page (the sidebar's, the command bar's) to read again. */
const announce = () => window.dispatchEvent(new Event('navigation-history-updated'))

/** Record the app's open page, each time it changes, and each record link clicked on the page. */
export function useAppVisits(app: { name: string; title: string }, open: readonly { label: string; address: string }[]): void {
  const user = getSessionUser()?.row_id
  const page = appPageAction(app, open)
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
  }, [user, page?.key]) // eslint-disable-line react-hooks/exhaustive-deps -- the page is its app and its rows' words

  useEffect(() => {
    if (!user) return
    const clicked = (event: MouseEvent) => {
      if (event.button !== 0) return
      const link = event.composedPath().find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement && el.dataset.recordLink === 'link')
      if (!link) return
      const action = recordLinkAction(app, { table: link.dataset.table, row: link.dataset.row, href: link.href, name: link.firstElementChild?.textContent ?? undefined })
      if (!action) return
      recordAction(user, action)
      announce()
    }
    // Capture: the page may stop the click on its way up (a single-page app opening the record in place).
    document.addEventListener('click', clicked, true)
    return () => document.removeEventListener('click', clicked, true)
  }, [user, app.name]) // eslint-disable-line react-hooks/exhaustive-deps -- an app's name is its identity
}
