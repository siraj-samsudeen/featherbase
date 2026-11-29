import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { adminPageTitle } from 'shared'
import { Button, Card, Notice, PageHeader, Select, Skeleton, inputClasses } from '@featherbase/shop-floor'
import { ApiError, api } from '../lib/api'
import { usePageTitle } from '../lib/page-title'
import type { ColumnDef } from '../lib/meta'
import { Result, StepLine, type AccessCheck } from '../components/AccessCheckSteps'
import { LinkControl } from '../components/LinkControl'
import { startViewingAs } from '../components/ViewAs'

// #1466 (screen A3 of docs/design/access-screens): how one person comes to read one Table's rows, step by step in
// the order the server applies it, with the rows left after each step and where each step comes from. The server
// counts with the conditions it reads the person's lists by, so the page says what the person gets. Counts and
// reasons only, never a row. System Managers only.

/** The person picker's column: a link to Person, as a form has one. */
const PERSON = { row_id: 'access-check-person', parent: '', position: 0, column_name: 'person', label: 'Person', column_type: 'Reference', reference_table: 'Person',
  choices: null, row_table: null, reqd: false, unique: false, default_value: null, read_only: false, hidden: false, in_list_view: false, tier: 'basic' } as unknown as ColumnDef

export function AccessCheckPage({ person, table, onChoose }: { person?: string; table?: string; onChoose: (next: { person?: string; table?: string }) => void }) {
  const title = adminPageTitle('access/check')!
  usePageTitle(title)
  const tables = useQuery({ queryKey: ['access-tables'], queryFn: () => api.get<{ data: { table: string; label: string }[] }>('/api/access/tables') })
  const check = useQuery({
    queryKey: ['access-check', person, table],
    queryFn: () => api.get<AccessCheck>(`/api/access/check?person=${encodeURIComponent(person!)}&table=${encodeURIComponent(table!)}`),
    enabled: Boolean(person && table),
    retry: false,
  })
  const [viewError, setViewError] = useState<string | null>(null)
  const data = person && table ? check.data : undefined
  return (
    <div className="flex max-w-5xl flex-col gap-4" data-testid="access-check">
      <PageHeader title={title} status="How one person comes to read one Table’s rows, step by step." />
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-64 max-w-full" data-testid="check-person">
          <LinkControl field={PERSON} value={person ?? ''} onChange={(value) => onChoose({ person: value ? String(value) : undefined })} pickOnly
            className={inputClasses()} common={{ 'aria-label': 'Person', placeholder: 'Choose a person' }} />
        </div>
        <span className="text-sm text-ink-muted">reading</span>
        <Select aria-label="Table" data-testid="check-table" wrapperClassName="w-64 max-w-full" value={table ?? ''} onChange={(event) => onChoose({ table: event.target.value || undefined })}>
          <option value="">Choose a Table</option>
          {/* a Table the address names that the list does not hold (a view, read as its base) is still shown as chosen */}
          {table && tables.data && !tables.data.data.some((line) => line.table === table) && <option value={table}>{table}</option>}
          {(tables.data?.data ?? []).map((line) => <option key={line.table} value={line.table}>{line.label}</option>)}
        </Select>
        {data?.view_as && (
          <Button className="ml-auto" data-testid="check-view-as" onClick={() => void startViewingAs({ person: data.person.id, name: data.person.name }, setViewError)}>
            View as {data.person.name}{data.person.detail && <span className="font-normal text-ink-muted"> · {data.person.detail}</span>}
          </Button>
        )}
      </div>
      {viewError && <Notice tone="negative">{viewError}</Notice>}
      {!(person && table) ? <Card className="p-4"><p className="text-sm text-ink-muted" data-testid="check-choose">Choose a person and a Table to see what they read of it, and why.</p></Card>
        : check.isPending ? <Skeleton label="Checking access" lines={6} />
        : check.isError ? (
          <div data-testid="check-error">
            <Notice tone="negative">
              <p>{check.error instanceof ApiError ? check.error.message : 'Cannot check access'}</p>
              <Button className="mt-2" onClick={() => void check.refetch()}>Try again</Button>
            </Notice>
          </div>
        ) : (
          <>
            <ol className="flex flex-col gap-2" aria-label="Steps" data-testid="check-steps">
              {check.data.steps.map((step) => <StepLine key={step.key} step={step} check={check.data} />)}
            </ol>
            <Result check={check.data} />
          </>
        )}
    </div>
  )
}
