import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Notice, Skeleton, cardClasses, fmtCount, pillClasses } from '@featherbase/shop-floor'
import { ApiError, api } from '../lib/api'
import { CheckOpensContext, Result, StepLine, type AccessCheck, type CheckOpens } from './AccessCheckSteps'
import { useViewAs } from './ViewAs'

// #1466 (screen A4 of docs/design/access-screens): while a tester views as someone, each list says how many of its
// Table's rows that person reads, "Showing N of M rows", and leads to the check of why. Both are asked as the
// tester (apps/server/src/view-as-rows.ts): counts and reasons, never a row.

/** What the server says of the person viewed on one Table. */
interface Rows { reads: number | null; total: number | null; why: boolean }

/** The count beside a list's title while viewing as someone; nothing otherwise, and nothing while it is not known. */
export function ViewAsRows({ table }: { table: string }) {
  const state = useViewAs()
  const viewing = state.data?.may ? state.data.viewing : null
  const rows = useQuery({
    queryKey: ['view-as-rows', viewing?.person, table],
    queryFn: () => api.get<Rows>(`/api/view_as/rows?table=${encodeURIComponent(table)}`),
    enabled: Boolean(viewing),
    retry: false,
  })
  const [asking, setAsking] = useState(false)
  const data = rows.data
  if (!viewing || !data || data.reads === null) return null
  const rowsWord = data.total === 1 || (data.total === null && data.reads === 1) ? 'row' : 'rows'
  return (
    <>
      <span className={pillClasses('text-xs')} data-testid="view-as-rows" title={`What ${viewing.name} reads of this Table, before any filter of the list.`}>
        Showing {fmtCount(data.reads)}{data.total !== null && ` of ${fmtCount(data.total)}`} {rowsWord}
        {data.why && (
          <>{' · '}
            <button type="button" className="font-medium text-action underline-offset-2 hover:underline" data-testid="view-as-why" aria-haspopup="dialog" onClick={() => setAsking(true)}>Why?</button>
          </>
        )}
      </span>
      {asking && <WhyDialog table={table} personLink={Boolean(state.data?.person_link)} onClose={() => setAsking(false)} />}
    </>
  )
}

/** Check access for the person viewed and this Table, in place: its page is an administrator's, which the person
 *  viewed may not open. A record is a link only where it opens for the person the pages now read as. */
function WhyDialog({ table, personLink, onClose }: { table: string; personLink: boolean; onClose: () => void }) {
  const check = useQuery({
    queryKey: ['view-as-check', table],
    queryFn: () => api.get<AccessCheck>(`/api/view_as/check?table=${encodeURIComponent(table)}`),
    retry: false,
  })
  // the person viewed reads this Table (it is their list), and their own record when Person opens for them
  const opens: CheckOpens = {
    opens: (kind, row) => (kind === 'Table' && row === check.data?.table.name) || (kind === 'Person' && personLink),
    changes: false,
  }
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-scrim/40 p-4 pt-[8vh]" onClick={onClose} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="view-as-why-title" className={cardClasses('w-full max-w-4xl p-4')} data-testid="view-as-why-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 id="view-as-why-title" className="text-base font-semibold text-ink">Check access</h2>
            <p className="text-sm text-ink-muted">Why these rows: each step the server applies, and the rows left after it.</p>
          </div>
          {/* eslint-disable-next-line jsx-a11y/no-autofocus */}
          <Button autoFocus onClick={onClose} data-testid="view-as-why-close">Close</Button>
        </div>
        {check.isPending ? <Skeleton label="Checking access" lines={6} />
          : check.isError ? <Notice tone="negative">{check.error instanceof ApiError ? check.error.message : 'Cannot check access'}</Notice>
          : (
            <CheckOpensContext.Provider value={opens}>
              <div className="flex flex-col gap-3">
                <ol className="flex flex-col gap-2" aria-label="Steps" data-testid="check-steps">
                  {check.data.steps.map((step) => <StepLine key={step.key} step={step} check={check.data} />)}
                </ol>
                <Result check={check.data} />
                <p className="text-[13px] text-ink-muted" data-testid="view-as-why-note">To change any of this, exit View as and open Check access.</p>
              </div>
            </CheckOpensContext.Provider>
          )}
      </div>
    </div>
  )
}
