import { createContext, useContext, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import type { RuleWord } from 'shared'
import { Sentence, cx, fmtCount } from '@featherbase/shop-floor'
import { AdminRecordLink, AppLink, ListLink, TableLink } from './AdminRecordLink'

// #1466: the steps of a check and its outcome, as Check access draws them and as a tester viewing as someone is
// shown them from a list ("Why?"). What the server says of one person on one Table (apps/server/src/access-check.ts).

export type StepKey = 'signed_in' | 'reaches' | 'rule' | 'data_scope' | 'policy' | 'shared'
export interface Step {
  key: StepKey
  title: string
  state: 'passes' | 'stops' | 'not_applying' | 'not_reached'
  words: RuleWord[]
  source: RuleWord[]
  rows: number | null
  uncounted: 'slow' | 'outside' | null
}
/** What the server says of one person on one Table (apps/server/src/access-check.ts). */
export interface AccessCheck {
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

const MARK: Record<Step['state'], { sign: string; label: string; classes: string }> = {
  passes: { sign: '✓', label: 'Applies, and lets them on', classes: 'bg-positive-tint text-positive' },
  stops: { sign: '✕', label: 'Stops them here', classes: 'bg-negative-tint text-negative' },
  not_applying: { sign: '–', label: 'Does not apply', classes: 'bg-tag text-ink-muted' },
  not_reached: { sign: '·', label: 'Not reached', classes: 'bg-tag text-ink-subtle' },
}

const rowsWord = (n: number) => `${fmtCount(n)} ${n === 1 ? 'row' : 'rows'}`

/** Which of the records a check names the viewer may open, and whether its steps lead to where they are changed.
 *  On Check access a System Manager opens them all. A tester viewing as someone opens what that person opens. */
export interface CheckOpens { opens: (table: string, row: string) => boolean; changes: boolean }
export const CheckOpensContext = createContext<CheckOpens>({ opens: () => true, changes: true })

function Record({ r }: { r: { table: string; row: string; name: string } }) {
  const canOpen = useContext(CheckOpensContext).opens(r.table, r.row)
  return r.table === 'Table' ? <TableLink table={r.row} label={r.name} canOpen={canOpen} />
    : r.table === 'Installed App' ? <AppLink name={r.row} title={r.name} canOpen={canOpen} />
    : <AdminRecordLink table={r.table} rowId={r.row} name={r.name} canOpen={canOpen} />
}
const Words = ({ parts }: { parts: RuleWord[] }) => <Sentence parts={parts} renderRecord={(r) => <Record r={r} />} />

/** What a step leaves, at its right: a count, or why there is none. */
function Left({ step }: { step: Step }) {
  if (step.state === 'not_reached' || step.state === 'stops') return <span className="text-ink-subtle">{step.state === 'stops' ? 'no rows' : 'not counted'}</span>
  if (step.key === 'signed_in') return null
  if (step.rows === null) return <span className="text-ink-subtle">{step.uncounted === 'outside' ? '—' : 'not counted'}</span>
  return <span className="tabular-nums text-ink">{step.key === 'shared' ? `+ ${rowsWord(step.rows)}` : rowsWord(step.rows)}</span>
}

/** Where a step is changed, beside where it comes from. */
function Change({ step, check, offered }: { step: Step; check: AccessCheck; offered: boolean }): ReactNode {
  if (step.state === 'not_reached' || !offered) return null
  const link = 'font-medium text-action underline-offset-2 hover:underline'
  if (step.key === 'reaches' || step.key === 'rule')
    return <Link to="/featherbase/admin/table/$table/access" params={{ table: check.table.name }} className={link} data-testid={`check-change-${step.key}`}>{step.key === 'rule' ? 'Change the rule' : 'Change the grants'}</Link>
  if (step.key === 'data_scope')
    return <ListLink table="Data Scope" testid="check-change-data_scope" filters={[['person', '=', check.person.id]]}>Their Data Scopes</ListLink>
  if (step.key === 'shared')
    return <ListLink table="Share" testid="check-change-shared" filters={[['share_table', '=', check.table.name], ['person', '=', check.person.id]]}>Shares with them</ListLink>
  return null
}

export function StepLine({ step, check }: { step: Step; check: AccessCheck }) {
  const mark = MARK[step.state]
  const change = Change({ step, check, offered: useContext(CheckOpensContext).changes })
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
export function Result({ check }: { check: AccessCheck }) {
  const { opens } = useContext(CheckOpensContext)
  const person = <AdminRecordLink table="Person" rowId={check.person.id} name={check.person.name} detail={check.person.detail} canOpen={opens('Person', check.person.id)} />
  const table = <TableLink table={check.table.name} label={check.table.label} canOpen={opens('Table', check.table.name)} />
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

