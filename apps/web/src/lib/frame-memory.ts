import type { QueryClient } from '@tanstack/react-query'
import type { SidebarRows } from 'shared'

// #1385 (slice 5, the owner's choice A, 29-Nov-2026): switching apps loads a new page, and the frame must not
// look rebuilt. The tab remembers what the frame last showed (the person's whoami, the app catalog, and the rows
// each app gave its sidebar), so the next page's frame draws them at once, and the server's answers replace them
// as they come. It lives in the tab only (sessionStorage), per signed-in person, and goes when they sign out.

const PREFIX = 'featherbase:frame:'
/** The queries the frame draws from; each is asked again on the new page, the remembered answer shown meanwhile. */
const REMEMBERED: readonly (readonly string[])[] = [['whoami'], ['app-catalog']]

interface Memory {
  queries: Record<string, unknown>
  rows: Record<string, SidebarRows>
}

function read(user: string): Memory {
  try {
    const saved = JSON.parse(sessionStorage.getItem(PREFIX + user) ?? 'null') as Memory | null
    if (saved && typeof saved === 'object' && saved.queries && saved.rows) return saved
  } catch { /* an unreadable or blocked store is an empty one */ }
  return { queries: {}, rows: {} }
}

function write(user: string, change: (memory: Memory) => void) {
  const memory = read(user)
  change(memory)
  try { sessionStorage.setItem(PREFIX + user, JSON.stringify(memory)) } catch { /* full or blocked: nothing kept */ }
}

/** Gives the client what the frame last showed this person, marked stale so it is asked again, and keeps what
 *  the server answers from now on. */
export function warmFrame(queryClient: QueryClient, user: string | undefined): () => void {
  if (!user) return () => {}
  const { queries } = read(user)
  for (const key of REMEMBERED) {
    const saved = queries[JSON.stringify(key)]
    if (saved !== undefined && queryClient.getQueryData(key) === undefined) queryClient.setQueryData(key, saved, { updatedAt: 0 })
  }
  return queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return
    const key = JSON.stringify(event.query.queryKey)
    if (REMEMBERED.some((remembered) => JSON.stringify(remembered) === key))
      write(user, (memory) => { memory.queries[key] = event.query.state.data })
  })
}

/** The rows an app gave its sidebar last, in this tab. */
export function rememberedRows(user: string | undefined, app: string): SidebarRows | undefined {
  return user ? read(user).rows[app] : undefined
}

export function rememberRows(user: string | undefined, app: string, rows: SidebarRows) {
  if (user) write(user, (memory) => { memory.rows[app] = { sections: rows.sections } })
}

/** Signing out forgets every person's frame in this tab. */
export function forgetFrames() {
  try {
    for (const key of Object.keys(sessionStorage)) if (key.startsWith(PREFIX)) sessionStorage.removeItem(key)
  } catch { /* blocked: nothing was kept */ }
}
