import { useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { adminPageTitle, type RuleWord } from 'shared'
import { Button, Card, Notice, PageHeader, Select, Sentence, Skeleton, cx, fmtCount, inputClasses } from '@featherbase/shop-floor'
import { ApiError, api } from '../lib/api'
import { usePageTitle } from '../lib/page-title'
import type { ColumnDef } from '../lib/meta'
import { AdminRecordLink, AppLink, ListLink, TableLink } from '../components/AdminRecordLink'
import { LinkControl } from '../components/LinkControl'
import { startViewingAs } from '../components/ViewAs'

// #1466 (screen A3 of docs/design/access-screens): how one person comes to read one Table's rows, step by step in
// the order the server applies it, with the rows left after each step and where each step comes from. The server
// counts with the conditions it reads the person's lists by, so the page says what the person gets. Counts and
// reasons only, never a row. System Managers only.

type StepKey = 'signed_in' | 'reaches' | 'rule' | 'data_scope' | 'policy' | 'shared'
interface Step {
  key: StepKey
  title: string
  state: 'passes' | 'stops' | 'not_applying' | 'not_reached'
  words: RuleWord[]
  source: RuleWord[]
  rows: number | null
  uncounted: 'slow' | 'outside' | null
}
/** What the server says of one person on one Table (apps/server/src/access-check.ts). */
interface AccessCheck {
  person: { id: string; name: string; detail: string | null }
  table: { name: string; label: string; app: { name: string; title: string } | null }
  steps: Step[]
  total: number | null
  reads: number | null
  shared: number | null
  stopped_at: StepKey | null
  can: { change: boolean; create: boolean; delete: boolean }
  view_as: boolean
}

/** The person picker's column: a link to Person, as a form has one. */
const PERSON = { row_id: 'access-check-person', parent: '', position: 0, column_name: 'person', label: 'Person', column_type: 'Reference', reference_table: 'Person',
  choices: null, row_table: null, reqd: false, unique: false, default_value: null, read_only: false, hidden: false, in_list_view: false, tier: 'basic' } as unknown as ColumnDef

const MARK: Record<Step['state'], { sign: string; label: string; classes: string }> = {
  passes: { sign: '✓', label: 'Applies, and lets them on', classes: 'bg-positive-tint text-positive' },
  stops: { sign: '✕', label: 'Stops them here', classes: 'bg-negative-tint text-negative' },
  not_applying: { sign: '–', label: 'Does not apply', classes: 'bg-tag text-ink-muted' },
  not_reached: { sign: '·', label: 'Not reached', classes: 'bg-tag text-ink-subtle' },
}

const rowsWord = (n: number) => `${fmtCount(n)} ${n === 1 ? 'row' : 'rows'}`
const record = (r: { table: string; row: string; name: string }) =>
  r.table === 'Table' ? <TableLink table={r.row} label={r.name} />
    : r.table === 'Installed App' ? <AppLink name={r.row} title={r.name} />
    : <AdminRecordLink table={r.table} rowId={r.row} name={r.name} />
const Words = ({ parts }: { parts: RuleWord[] }) => <Sentence parts={parts} renderRecord={record} />

/** What a step leaves, at its right: a count, or why there is none. */
function Left({ step }: { step: Step }) {
  if (step.state === 'not_reached' || step.state === 'stops') return <span className="text-ink-subtle">{step.state === 'stops' ? 'no rows' : 'not counted'}</span>
  if (step.key === 'signed_in') return null
  if (step.rows === null) return <span className="text-ink-subtle">{step.uncounted === 'outside' ? '—' : 'not counted'}</span>
  return <span className="tabular-nums text-ink">{step.key === 'shared' ? `+ ${rowsWord(step.rows)}` : rowsWord(step.rows)}</span>
}

/** Where a step is changed, beside where it comes from. */
function Change({ step, check }: { step: Step; check: AccessCheck }): ReactNode {
  if (step.state === 'not_reached') return null
  const link = 'font-medium text-action underline-offset-2 hover:underline'
  if (step.key === 'reaches' || step.key === 'rule')
    return <Link to="/featherbase/admin/table/$table/access" params={{ table: check.table.name }} className={link} data-testid={`check-change-${step.key}`}>{step.key === 'rule' ? 'Change the rule' : 'Change the grants'}</Link>
  if (step.key === 'data_scope')
    return <ListLink table="Data Scope" testid="check-change-data_scope" filters={[['person', '=', check.person.id]]}>Their Data Scopes</ListLink>
  if (step.key === 'shared')
    return <ListLink table="Share" testid="check-change-shared" filters={[['share_table', '=', check.table.name], ['person', '=', check.person.id]]}>Shares with them</ListLink>
  return null
}

function StepLine({ step, check }: { step: Step; check: AccessCheck }) {
  const mark = MARK[step.state]
  const change = Change({ step, check })
  return (
    <li className={cx('grid grid-cols-[1.75rem_13rem_minmax(0,1fr)_auto] items-start gap-x-3 rounded-card border px-4 py-3 text-sm', step.state === 'stops' ? 'border-negative bg-negative-tint/40' : 'border-border')}
      data-testid={`check-step-${step.key}`} data-state={step.state}>
      <span role="img" aria-label={mark.label} title={mark.label} className={cx('grid size-6 place-items-center rounded-full text-[13px] font-semibold', mark.classes)}>{mark.sign}</span>
      <span className={cx('font-semibold', step.state === 'not_reached' ? 'text-ink-subtle' : 'text-ink')} data-testid="check-step-title">{step.title}</span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={step.state === 'not_reached' ? 'text-ink-subtle' : 'text-ink'} data-testid="check-step-words">
          {step.state === 'not_reached' ? 'Not reached: a step above stops them.' : <Words parts={step.words} />}
        </span>
        {(step.source.length > 0 || change) && (
          <span className="text-[13px] text-ink-muted" data-testid="check-step-source">
            {step.source.length > 0 && <Words parts={step.source} />}{step.source.length > 0 && change && ' · '}{change}
          </span>
        )}
      </span>
      <span className="whitespace-nowrap text-right" data-testid="check-step-rows"><Left step={step} /></span>
    </li>
  )
}

/** The outcome in one sentence: how many of how many rows, and whether they can change them. */
function Result({ check }: { check: AccessCheck }) {
  const person = <AdminRecordLink table="Person" rowId={check.person.id} name={check.person.name} detail={check.person.detail} />
  const table = <TableLink table={check.table.name} label={check.table.label} />
  const of = check.total ? `the ${rowsWord(check.total)}` : 'the rows'
  const shared = check.shared ? ` ${rowsWord(check.shared)} shared with them ${check.shared === 1 ? 'opens' : 'open'} by ${check.shared === 1 ? 'its' : 'their'} link, outside the list.` : ''
  const change = check.can.change ? 'can change them' : 'cannot change them'
  return (
    <p className="rounded-control bg-fill px-4 py-3 text-sm text-ink" data-testid="check-result">
      <span className="font-semibold">Result: </span>
      {check.stopped_at === 'signed_in' ? <>{person} cannot sign in, so reads nothing of {table}.</>
        : check.stopped_at ? <>{person} reads none of {of} of {table}.{shared}</>
        : check.reads === null ? <>{person} reads {table}, and {change}. Its rows were not counted{check.steps.some((step) => step.uncounted === 'slow') ? ' in time' : ' here'}.{shared}</>
        : <>{person} reads {fmtCount(check.reads)} of {check.total === null ? 'its rows' : rowsWord(check.total)} of {table}, and {change}.{shared}</>}
    </p>
  )
}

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
