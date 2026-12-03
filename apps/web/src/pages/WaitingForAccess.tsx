import { useState } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { Segmented, SplitWithPane } from '@featherbase/shop-floor'
import { AccessRequestDrawer } from '../components/AccessRequestDrawer'
import { api } from '../lib/api'
import { Link } from '@tanstack/react-router'
import { adminPageTitle } from 'shared'
import { ListView } from '../components/ListView'
import type { Filter } from '../components/ListFilters'

// #429, #835, #955: who is waiting for access, per app. Someone who opens an
// app (or Featherbase itself) without access asks for it, and each request is
// an Access Request row; the page is that Table's standard list, so it sorts,
// filters by App, searches and picks columns like any list. The server drops
// a request once its person can open that app, before it counts the menu
// badge; the page asks for that count first so it never lists one that went.
// #1173: a click on a line opens the request in a drawer beside the list, to
// approve, decline or dismiss it; declined requests have a view of their own.

export type WaitingView = 'waiting' | 'declined' | 'approved'
const NOT_DECLINED: Filter[] = [['declined_at', '=', null]]
const DECLINED: Filter[] = [['declined_at', '!=', null]]
const DECLINED_COLUMNS = ['declined_at', 'declined_by', 'declined_reason']

export const WAITING_COUNT_QUERY_KEY = ['waiting-for-access-count'] as const

/** Saving or deleting a person or a role assignment can change who is
 *  waiting, so the Person list and the menu count are asked again. */
export async function refreshWaitingAfterSave(queryClient: QueryClient, table: string): Promise<void> {
  if (table !== 'Person' && table !== 'Has Role') return
  await queryClient.invalidateQueries({ queryKey: ['list', 'Access Request'] })
  await queryClient.invalidateQueries({ queryKey: WAITING_COUNT_QUERY_KEY })
}

/** The one request a filter names by its id, if it names exactly one. */
export function oneRequest(filters: Filter[]): string | null {
  if (filters.length !== 1) return null
  const [column, op, value] = filters[0]
  if (column !== 'row_id') return null
  if (op === '=' && typeof value === 'string') return value
  if (op === 'in' && Array.isArray(value) && value.length === 1 && typeof value[0] === 'string') return value[0]
  return null
}

export function WaitingForAccess({ filters, onFiltersChange, view = 'waiting', onViewChange }: {
  filters: Filter[]
  onFiltersChange: (next: Filter[]) => void
  view?: WaitingView
  onViewChange?: (next: WaitingView) => void
}) {
  const queryClient = useQueryClient()
  // A link to one request (row_id in [that one]) opens it straight away.
  const [open, setOpen] = useState<string | null>(() => oneRequest(filters))
  const [done, setDone] = useState<string | null>(null)
  // The count settles the requests whose person got access since; until it
  // answers, no list (a cached one could still hold them).
  const settled = useQuery({
    queryKey: ['waiting-for-access-settled'],
    gcTime: 0,
    queryFn: async () => {
      const answer = await api.get<{ count: number }>('/api/people/waiting_for_access/count')
      queryClient.setQueryData(WAITING_COUNT_QUERY_KEY, answer)
      queryClient.removeQueries({ queryKey: ['list', 'Access Request'] })
      return answer
    },
  })
  if (settled.isPending) return <div data-testid="waiting-for-access" />
  const declined = view === 'declined'
  const breadcrumb = (
    <div className="text-xs text-ink-subtle">
      <Link to="/featherbase/admin" className="hover:text-ink">Home</Link>
      {' / People and access'}
    </div>
  )
  const subtitle = (words: string) => (
    <span className="flex flex-col gap-2">
      <span>{words}</span>
      <span className="flex flex-wrap items-center gap-3">
        <Segmented label="Which requests" value={view} onChange={(next) => { setOpen(null); setDone(null); onViewChange?.(next) }}
          options={[{ value: 'waiting', label: 'Waiting' }, { value: 'approved', label: 'Approved' }, { value: 'declined', label: 'Declined' }]} />
        {done && <span role="status" className="font-semibold text-positive" data-testid="waiting-done">✓ {done}</span>}
      </span>
    </span>
  )
  // A link to one request shows just that request, the width of the page;
  // closing or deciding it goes back to everyone waiting.
  const focus = oneRequest(filters)
  if (focus && open === focus) {
    const back = () => { setOpen(null); onFiltersChange([]) }
    return (
      <div data-testid="waiting-for-access" className="h-full overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-3 px-4 py-4">
          <div className="text-xs text-ink-subtle">
            <Link to="/featherbase/admin" className="hover:text-ink">Home</Link>
            {' / People and access / '}
            <button type="button" className="hover:text-ink hover:underline" onClick={back} data-testid="waiting-all">Waiting for access</button>
          </div>
          <AccessRequestDrawer key={open} id={open} onClose={back} wide
            onDone={(message) => { back(); setDone(message) }} />
        </div>
      </div>
    )
  }
  return (
    <div data-testid="waiting-for-access" className="h-full">
      {view === 'approved' ? (
        // Who was given access from here and what, newest first: one row per approve.
        <ListView
          key="approved"
          table="Access Approval"
          noNarrow
          filters={filters}
          onFiltersChange={onFiltersChange}
          defaultOrderBy="approved_at desc"
          title="Approved access"
          breadcrumb={breadcrumb}
          subtitle={subtitle('Everyone given access from here, newest first: what they got, for which job and section, and who approved it.')}
          empty={<span data-testid="approved-empty">Nobody has been approved from here yet.</span>}
        />
      ) : (
      <SplitWithPane place="right" pane={open ? (
        <AccessRequestDrawer key={open} id={open} onClose={() => setOpen(null)}
          onDone={(message) => { setOpen(null); setDone(message) }} />
      ) : null}>
        <ListView
            table="Access Request"
            noNarrow
            filters={filters}
            onFiltersChange={onFiltersChange}
            baseFilters={declined ? DECLINED : NOT_DECLINED}
            onRowOpen={(row) => { setDone(null); setOpen(row) }}
            openRow={open ?? undefined}
            extraColumns={declined ? DECLINED_COLUMNS : undefined}
            defaultOrderBy={declined ? 'declined_at desc' : 'created_at desc'}
            title={declined ? 'Declined access requests' : adminPageTitle('waiting-for-access')}
            breadcrumb={breadcrumb}
            subtitle={subtitle(declined ? 'Declined requests, newest first.' : 'People who opened an app without access. Click one to decide.')}
            empty={declined
              ? <span data-testid="declined-empty">Nothing declined.</span>
              : <span data-testid="waiting-empty">Nobody is waiting. Someone who opens an app they have no access to shows up here.</span>}
          />
      </SplitWithPane>
      )}
    </div>
  )
}
