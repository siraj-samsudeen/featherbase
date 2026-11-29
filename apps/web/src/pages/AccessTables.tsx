import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { adminPageTitle, policyNarrowing, tableHref, type RowRule } from 'shared'
import { Chip, DataList, GroupChip, PageHeader, SearchInput, fmtCount, type ChipHue, type DataColumn } from '@featherbase/shop-floor'
import { ApiError, api } from '../lib/api'
import { usePageTitle } from '../lib/page-title'
import { AppLink, ListLink, Listed, RoleLink, TableLink } from '../components/AdminRecordLink'

// #1466 (screen A1 of docs/design/access-screens): every Table's access on one list, one line per Table (a
// Sub-table and a view follow another Table and are not listed): who reaches it, which of its rows they read, and
// what else narrows them. Each line leads to that Table's Access page, where it is changed. System Managers only.

/** What the server says of one Table (apps/server/src/access-tables.ts). */
interface Line {
  table: string
  label: string
  app: { name: string; title: string } | null
  readers: string[]
  own_readers: string[]
  everyone: boolean
  rule: RowRule | null
  rule_columns: string[]
  everyone_reads_whole: boolean
  narrowed: boolean
  data_scope_people: number
  data_scope_tables: string[]
  policy: { roles: string[]; shared: string | null; follows: string | null } | null
}

/** The rule in the words its Access page chooses it by. */
const RULE: Record<RowRule['kind'], string> = {
  all: 'Every row', own: 'Their own', places: 'Their places', through: 'Through another', administrators: 'Administrators only',
}

const FILTERS: { key: string; label: string; holds: (line: Line) => boolean }[] = [
  { key: 'all', label: 'All', holds: () => true },
  { key: 'everyone', label: 'Everyone reads every row', holds: (line) => line.everyone_reads_whole },
  { key: 'closed', label: 'Closed, no rule yet', holds: (line) => !line.rule },
  { key: 'narrowed', label: 'Narrowed', holds: (line) => line.narrowed },
]

const accessHref = (table: string) => `${tableHref(table)}/access`

/** The rule as a tag: red while there is none, amber when everyone who signs in reads every row. */
function RuleTag({ line }: { line: Line }) {
  const hue: ChipHue = !line.rule ? 'red' : line.everyone_reads_whole ? 'amber' : line.rule.kind === 'all' ? 'grey' : 'green'
  return (
    <span className="flex flex-col items-start gap-1" data-testid="rule-tag">
      <Chip hue={hue}>{line.rule ? RULE[line.rule.kind] : 'Closed · no rule yet'}</Chip>
      {line.rule_columns.length > 0 && <span className="text-[13px] text-ink-muted" data-testid="rule-columns">{line.rule_columns.join(', ')}</span>}
    </span>
  )
}

/** Who reaches the Table and, beneath, whose grant is for their own rows only: that narrows before the rule does. */
function Who({ line }: { line: Line }) {
  const who = line.everyone ? 'Everyone who signs in'
    : line.readers.length ? <Listed items={line.readers.map((role) => <RoleLink key={role} role={role} />)} />
    // no role holds a grant: System Managers still reach it, unless an app's policy keeps them out too
    : <span className="text-ink-muted">{line.policy && !line.policy.roles.includes('System Manager') ? 'No one yet' : 'System Managers only'}</span>
  const every = line.own_readers.length === line.readers.length
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span>{who}</span>
      {line.own_readers.length > 0 && (
        <span className="text-[13px] text-ink-muted" data-testid="own-rows-only">
          {every ? 'their own rows only' : <><Listed items={line.own_readers.map((role) => <RoleLink key={role} role={role} />)} />: their own rows only</>}
        </span>
      )}
    </span>
  )
}

function Narrowed({ line }: { line: Line }) {
  const { policy } = line
  return (
    <div className="flex flex-col gap-0.5" data-testid="also-narrowed">
      {line.data_scope_people > 0 && (
        <span>
          Data Scope: <ListLink table="Data Scope" testid="scope-link" filters={[['allow_table', 'in', line.data_scope_tables]]}>
            {fmtCount(line.data_scope_people)} {line.data_scope_people === 1 ? 'person' : 'people'}
          </ListLink>
        </span>
      )}
      {policy && (
        <span>
          App policy: only <Listed last="or" items={policy.roles.map((role) => <RoleLink key={role} role={role} />)} />
          {policyNarrowing(policy) && `; ${policyNarrowing(policy)}`}
        </span>
      )}
    </div>
  )
}

const COLUMNS: DataColumn<Line>[] = [
  { key: 'table', header: 'Table', phone: 'title', cell: (line) => <span className="sm:whitespace-nowrap"><TableLink table={line.table} label={line.label} href={accessHref(line.table)} /></span> },
  { key: 'app', header: 'App', phone: 'meta', cell: (line) => (line.app ? <AppLink {...line.app} /> : '—') },
  { key: 'who', header: 'Who reaches it', phone: 'value', cell: (line) => <Who line={line} /> },
  { key: 'rule', header: 'Which rows they read', phone: 'status', cell: (line) => <RuleTag line={line} /> },
  { key: 'narrowed', header: 'Also narrowed by', phone: 'value', cell: (line) => <Narrowed line={line} /> },
  {
    key: 'action', header: <span className="sr-only">Action</span>, align: 'end', phone: 'hidden',
    cell: (line) => (
      <Link to="/featherbase/admin/table/$table/access" params={{ table: line.table }} className="font-medium text-action underline-offset-2 hover:underline"
        aria-label={`${line.rule ? 'Open' : 'Set up'} access to ${line.label}`} data-testid="access-action">
        {line.rule ? 'Open' : 'Set up'}
      </Link>
    ),
  },
]

export function AccessTablesPage() {
  const title = adminPageTitle('access/tables')!
  usePageTitle(title)
  const report = useQuery({ queryKey: ['access-tables'], queryFn: () => api.get<{ data: Line[] }>('/api/access/tables') })
  const [filter, setFilter] = useState('all')
  const [find, setFind] = useState('')
  const lines = report.data?.data ?? []
  const wanted = find.trim().toLowerCase()
  const shown = lines.filter(FILTERS.find((f) => f.key === filter)!.holds).filter((line) => !wanted || line.label.toLowerCase().includes(wanted))
  return (
    <div className="flex flex-col gap-4" data-testid="access-tables">
      <PageHeader title={title} status="Who reaches each Table, and which of its rows they read." />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2" data-testid="access-filters">
          {FILTERS.map((f) => <GroupChip key={f.key} label={f.label} count={report.data ? lines.filter(f.holds).length : undefined} selected={filter === f.key} onSelect={() => setFilter(f.key)} />)}
        </div>
        <div className="w-64 max-w-full">
          <SearchInput aria-label="Search Tables" placeholder="Search Tables" value={find} onChange={(event) => setFind(event.target.value)} data-testid="access-tables-find" />
        </div>
      </div>
      <DataList
        caption={title}
        rows={shown}
        columns={COLUMNS}
        rowKey={(line) => line.table}
        rowTestId={(line) => `access-line-${line.table}`}
        state={report.isPending ? 'loading' : report.isError ? 'error' : 'ready'}
        error={report.error instanceof ApiError ? report.error.message : undefined}
        onRetry={() => void report.refetch()}
        empty={wanted
          ? { title: `No Table matches “${find.trim()}”`, body: 'Search looks at Table names.' }
          : { title: 'No Table here', body: 'No Table fits this filter.' }}
      />
    </div>
  )
}
