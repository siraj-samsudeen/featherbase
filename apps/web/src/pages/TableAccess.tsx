import { useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { rowRuleSentence, tableHref, type RowRule, type RowRuleDraft } from 'shared'
import {
  Button, Card, ChoiceCards, Notice, PageHeader, PickMany, RecordLink, Select, Sentence, TABLE_CLASSES, cellClasses, fmtCount, headCellClasses,
  labelClasses,
} from '@featherbase/shop-floor'
import { ApiError, api } from '../lib/api'
import { ModuleCrumb } from '../components/ModuleCrumb'
import { LeaveQuestion, UnsavedBar, useLeaveGuard } from '../components/UnsavedChanges'

// #1466 (screen A2 of docs/design/access-screens): one Table's access on one page, top to bottom in the order the
// server checks it. 1: its grants (who reaches it), as the permission grid had them. 2: its row rule (which rows
// they read), chosen from the closed set and said back as a sentence before saving. 3: what else narrows its
// rows, shown here and edited where it lives. System Managers only: the server refuses both reads to anyone else.
// The page reads the Table's definition and settings, never its rows, so it opens for a Table whose access policy
// keeps the System Manager from the rows. Save is one request, saved whole or not at all; leaving with something
// unsaved asks first, as the record form does.

const FLAGS = [
  { key: 'can_read', label: 'Read' },
  { key: 'can_write', label: 'Write' },
  { key: 'can_create', label: 'Create' },
  { key: 'can_delete', label: 'Delete' },
  { key: 'can_submit', label: 'Submit' },
  { key: 'can_cancel', label: 'Cancel' },
  { key: 'can_amend', label: 'Amend' },
] as const

type Flags = Record<string, boolean>
interface PermissionsResponse {
  table: string
  roles: string[]
  perms: (Flags & { role: string })[]
}

type Kind = RowRule['kind']
interface NamedColumn { name: string; label: string }
/** What the server says of one Table's access (apps/server/src/table-access.ts). */
interface TableAccess {
  table: string
  label: string
  kind: 'table' | 'sub_table' | 'settings' | 'view'
  module: string | null
  /** Whether the viewer may open the Table itself (an access policy may keep a System Manager out). */
  can_open: boolean
  connected: boolean
  app: { name: string; title: string } | null
  follows: { table: string; label: string }[]
  rule: RowRule | null
  from: 'instance' | 'app' | 'none'
  app_rule: RowRule | null
  kinds: Kind[]
  person_columns: NamedColumn[]
  through_columns: (NamedColumn & { table: string; table_label: string })[]
  place_columns: NamedColumn[]
  place_kinds: string[]
  limits: { data_scope_people: number; data_scope_tables: string[]; shared_rows: number; shared_people: number; policy: { roles: string[]; shared: string | null; follows: string | null } | null }
}

const CHOICES: { value: Kind; title: string; detail: string }[] = [
  { value: 'all', title: 'Every row', detail: 'Whoever reaches it' },
  { value: 'own', title: 'Their own', detail: 'Created by or named in' },
  { value: 'places', title: 'Their places', detail: 'From the org chart' },
  { value: 'through', title: 'Through another', detail: 'Rows of a row they read' },
  { value: 'administrators', title: 'Administrators', detail: 'No one else' },
]
const NARROWING: Kind[] = ['own', 'places', 'through']

/** The rule as it is being chosen. Each kind keeps what was picked for it, so trying another kind loses nothing. */
interface Draft {
  kind: Kind | null
  named: string[]
  places: Record<string, string>
  through: string
  wholeFor: string[]
}

function draftOf(rule: RowRule | null): Draft {
  return {
    kind: rule?.kind ?? null,
    named: rule?.kind === 'own' ? [...(rule.columns ?? [])] : [],
    places: rule?.kind === 'places' ? { ...rule.columns } : {},
    through: rule?.kind === 'through' ? rule.column : '',
    wholeFor: rule && 'whole_for' in rule ? [...(rule.whole_for ?? [])] : [],
  }
}

/** The rule the draft says, as it is sent: the server judges it, a half-made one included. */
function ruleOf(draft: Draft): RowRuleDraft | null {
  if (!draft.kind) return null
  if (draft.kind === 'all' || draft.kind === 'administrators') return { kind: draft.kind }
  const whole = draft.wholeFor.length ? { whole_for: draft.wholeFor } : {}
  if (draft.kind === 'own') return { kind: 'own', ...(draft.named.length ? { columns: draft.named } : {}), ...whole }
  if (draft.kind === 'places') return { kind: 'places', columns: draft.places, ...whole }
  return { kind: 'through', ...(draft.through ? { column: draft.through } : {}), ...whole }
}

/** A record named on the page, opened in place: leaving then asks about unsaved changes as any other way out does. */
function Rec(props: { table: string; rowId: string; name: string; href?: string; canOpen?: boolean }) {
  const navigate = useNavigate()
  return <RecordLink {...props} onNavigate={(href) => void navigate({ href })} />
}
const TableLink = ({ table, label, canOpen = true }: { table: string; label: string; canOpen?: boolean }) => <Rec table="Table" rowId={table} name={label} href={tableHref(table)} canOpen={canOpen} />
const RoleLink = ({ role }: { role: string }) => <Rec table="Role" rowId={role} name={role} />

/** Links in a line: "A", "A and B", "A, B and C". */
function Listed({ items, last = 'and' }: { items: ReactNode[]; last?: string }) {
  return <>{items.map((item, i) => <span key={i}>{i > 0 && (i === items.length - 1 ? ` ${last} ` : ', ')}{item}</span>)}</>
}

function Section({ number, title, note, testid, children }: { number: number; title: string; note: string; testid: string; children: ReactNode }) {
  return (
    <Card data-testid={testid} title={<>{number} · {title} <span className="ml-1 text-[13px] font-normal text-ink-subtle">{note}</span></>}>
      <div className="flex flex-col gap-3 px-4 pb-4 pt-3">{children}</div>
    </Card>
  )
}

/** A picker with its label beside it, as the mockup lays them out. */
function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[11rem_1fr]">
      <span className={labelClasses('mb-0')}>{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** A list of the Admin narrowed to the rows that concern this Table: where a further limit is edited. */
function ListLink({ table, filters, testid, children }: { table: string; filters: [string, string, unknown][]; testid: string; children: ReactNode }) {
  return <Link to="/featherbase/admin/table/$table" params={{ table }} search={{ filters: JSON.stringify(filters) }} className="font-medium text-action underline-offset-2 hover:underline" data-testid={testid}>{children}</Link>
}

/** `address` is the Table as the address names it; the server says which Table that is. `problem` draws a Table
 *  that is not there (deleted, renamed) as every Table page does. */
export function TableAccessPage({ address, problem }: { address: string; problem: (error: unknown, retry: () => void) => ReactNode }) {
  const queryClient = useQueryClient()
  const access = useQuery({ queryKey: ['table-access', address], queryFn: () => api.get<TableAccess>(`/api/table_def/${encodeURIComponent(address)}/access`), retry: false })
  const table = access.data?.table ?? ''
  const enc = encodeURIComponent(table)
  const grants = useQuery({ queryKey: ['permissions', table], queryFn: () => api.get<PermissionsResponse>(`/api/permissions/${enc}`), enabled: Boolean(table) })

  const [matrix, setMatrix] = useState<Record<string, Flags>>({})
  const [listed, setListed] = useState<string[]>([])
  const [dirtyRoles, setDirtyRoles] = useState<Set<string>>(new Set())
  const [draft, setDraft] = useState<Draft>(draftOf(null))
  const [ruleDirty, setRuleDirty] = useState(false)
  /** An app's Table: the System Manager asked to set this instance's own rule. */
  const [changing, setChanging] = useState(false)
  /** An app's Table with a rule of this instance's: Save takes it away, and the app's rule is followed again. */
  const [returning, setReturning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [grantError, setGrantError] = useState<string | null>(null)
  const [ruleError, setRuleError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState(0)

  useEffect(() => {
    if (!grants.data) return
    const next: Record<string, Flags> = {}
    for (const role of grants.data.roles) {
      const existing = grants.data.perms.find((p) => p.role === role)
      next[role] = Object.fromEntries(FLAGS.map((f) => [f.key, existing ? Boolean(existing[f.key]) : false]))
    }
    setMatrix(next)
    // only the roles that hold a grant are listed; one added here stays until the page is left
    setListed((before) => grants.data.roles.filter((role) => before.includes(role) || FLAGS.some((f) => next[role]![f.key])))
    setDirtyRoles(new Set())
  }, [grants.data])

  useEffect(() => {
    if (!access.data) return
    setDraft(draftOf(access.data.rule))
    setRuleDirty(false)
    setChanging(false)
    setReturning(false)
  }, [access.data])

  const dirty = dirtyRoles.size > 0 || ruleDirty
  const leaveGuard = useLeaveGuard(dirty)

  if (access.isError && !(access.error instanceof ApiError && access.error.status === 403))
    return <>{problem(access.error, () => void access.refetch())}</>
  if (grants.isError || access.isError) {
    const error = access.error ?? grants.error
    return (
      <div data-testid="table-access" className="flex flex-col gap-4">
        <PageHeader title={access.data ? `Access to ${access.data.label}` : 'Access'} />
        <div data-testid="perm-error"><Notice tone="negative">{error instanceof ApiError ? error.message : 'Cannot load permissions'}</Notice></div>
      </div>
    )
  }
  if (!grants.data || !access.data) return <div className="p-4 text-ink-subtle">Loading…</div>

  const info = access.data
  const followsBase = info.kind === 'view'
  /** An app's rule is shown, not offered, until the System Manager asks to change it for this instance. */
  const locked = (info.from === 'app' && !changing) || returning
  const policy = info.limits.policy
  const policyRoles = policy && <Listed last="or" items={policy.roles.map((role) => <RoleLink key={role} role={role} />)} />
  const column = (name: string) => [...info.person_columns, ...info.through_columns, ...info.place_columns].find((c) => c.name === name)?.label ?? name
  const target = (name: string) => {
    const found = info.through_columns.find((c) => c.name === name)
    return found ? { table: found.table, name: found.table_label } : undefined
  }
  const placeKinds = [...new Set([...info.place_kinds, ...Object.keys(draft.places)])]
  const unlisted = grants.data.roles.filter((role) => !listed.includes(role))

  function toggle(role: string, key: string) {
    setMatrix((m) => ({ ...m, [role]: { ...m[role], [key]: !m[role]![key] } }))
    setDirtyRoles((d) => new Set(d).add(role))
    setSavedAt(0)
  }
  function change(next: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...next }))
    setRuleDirty(true)
    setSavedAt(0)
    setRuleError(null)
  }

  /** One request, saved whole or not at all: a refused rule saves no grant, and the page does not say Saved. */
  async function save() {
    setSaving(true)
    setGrantError(null)
    setRuleError(null)
    try {
      await api.put(`/api/table_def/${enc}/access`, {
        grants: [...dirtyRoles].map((role) => ({ role, ...matrix[role] })),
        ...(ruleDirty ? { row_rule: returning ? null : ruleOf(draft) } : {}),
      })
    } catch (e) {
      // the server's reason, beside the choice it concerns: the rule's in section 2, any other in section 1
      const rule = e instanceof ApiError ? e.fields?.row_rule : undefined
      if (rule) setRuleError(rule)
      else setGrantError(e instanceof ApiError ? e.message : 'Failed to save')
      setSaving(false)
      return
    }
    setDirtyRoles(new Set())
    setRuleDirty(false)
    setReturning(false)
    await Promise.all([queryClient.invalidateQueries({ queryKey: ['permissions', table] }), queryClient.invalidateQueries({ queryKey: ['table-access', address] })])
    setSavedAt(Date.now())
    setSaving(false)
  }

  /** Back to the app's rule, once saved: the app's rule is shown, and Save takes this instance's away. */
  function returnToApp() {
    setDraft(draftOf(info.app_rule))
    setReturning(true)
    setRuleDirty(true)
    setRuleError(null)
    setSavedAt(0)
  }

  const refusal = ruleError && <div data-testid="rule-error"><Notice tone="negative">{ruleError}</Notice></div>
  const wholeFor = (
    <Line label="These roles read every row">
      <PickMany label="These roles read every row" addLabel="Add a role" value={draft.wholeFor} onChange={(wholeFor) => change({ wholeFor })}
        // not System Manager: they read every row whatever the rule says
        options={grants.data.roles.filter((role) => role !== 'System Manager').map((role) => ({ value: role, label: role }))} renderPicked={(role) => <RoleLink role={role} />}
        empty="This instance has no roles yet." />
    </Line>
  )

  return (
    <div data-testid="table-access" className="flex max-w-5xl flex-col gap-4">
      <PageHeader
        // The path starts where the Table's list and record do, at its module.
        breadcrumb={<><ModuleCrumb meta={{ name: info.table, module: info.module }} className="hover:text-ink" /> / <TableLink table={info.table} label={info.label} canOpen={info.can_open} /> / Access</>}
        title={`Access to ${info.label}`}
        actions={<>
          {savedAt > 0 && !dirty && <span className="text-sm text-positive" data-testid="perm-saved">Saved</span>}
          <Button variant="primary" data-testid="perm-save" disabled={saving || !dirty} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</Button>
        </>}
      />

      <Section number={1} title="Who reaches this Table" note="grants" testid="access-grants">
        {grantError && <div data-testid="perm-save-error"><Notice tone="negative">{grantError}</Notice></div>}
        {followsBase ? (
          <Notice>A view takes no grants of its own: whoever reaches <Listed items={info.follows.map((t) => <TableLink key={t.table} {...t} />)} /> reaches it.</Notice>
        ) : (
          <>
            {policy && (
              <p className="text-sm text-ink" data-testid="grants-policy">
                A grant here reaches only those who also hold {policyRoles}: the app’s access policy lets in no one else, not even a System Manager.
              </p>
            )}
            {listed.length === 0
              ? <p className="text-sm text-ink-muted" data-testid="no-grants">{policy ? 'No role holds a grant on this Table yet.' : 'No role reaches this Table yet. Only System Managers do.'}</p>
              : (
                <div className="overflow-x-auto">
                  <table className={TABLE_CLASSES}>
                    <thead>
                      <tr>
                        <th className={headCellClasses({ first: true })}>Role</th>
                        {FLAGS.map((f, i) => <th key={f.key} className={headCellClasses({ last: i === FLAGS.length - 1, className: 'text-center' })}>{f.label}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {listed.map((role) => (
                        <tr key={role} className="group" data-testid={`grant-row-${role}`}>
                          <td className={cellClasses({ first: true })}><RoleLink role={role} /></td>
                          {FLAGS.map((f, i) => (
                            <td key={f.key} className={cellClasses({ last: i === FLAGS.length - 1, className: 'text-center' })}>
                              {/* The label is the thumb-sized target on a touch screen (index.css). */}
                              <label className="cursor-pointer justify-center">
                                <input type="checkbox" aria-label={`${role}: ${f.label}`} data-testid={`perm-${role}-${f.key}`}
                                  checked={matrix[role]?.[f.key] ?? false} onChange={() => toggle(role, f.key)} />
                              </label>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            {unlisted.length > 0 && (
              <Select aria-label="Add a role" data-testid="add-role" value="" wrapperClassName="w-56 max-w-full"
                onChange={(event) => { if (event.target.value) setListed((before) => [...before, event.target.value]) }}>
                <option value="">+ Add a role</option>
                {unlisted.map((role) => <option key={role} value={role}>{role}</option>)}
              </Select>
            )}
          </>
        )}
      </Section>

      <Section number={2} title="Which rows they read" note="row rule" testid="access-rule">
        {info.kinds.length === 0 ? (
          <div data-testid="rule-follows">
            <Notice>
              {info.kind === 'view' ? 'A view has no rule of its own: it is read by the rule of ' : 'A Sub-table has no rule of its own: its rows follow the row that holds them, in '}
              {info.follows.length ? <Listed items={info.follows.map((t) => <TableLink key={t.table} {...t} />)} /> : 'a Table that does not hold it yet'}.
            </Notice>
          </div>
        ) : (
          <>
            {info.app && (
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink" data-testid="rule-source">
                {returning ? <span>Follows the <Rec table="Installed App" rowId={info.app.name} name={info.app.title} href="/featherbase/admin/apps" /> app’s rule again once saved.</span>
                  : info.from === 'instance' ? <span>Set on this instance.</span>
                  : info.from === 'app' ? <span>Set by the <Rec table="Installed App" rowId={info.app.name} name={info.app.title} href="/featherbase/admin/apps" /> app.</span>
                  : <span>The <Rec table="Installed App" rowId={info.app.name} name={info.app.title} href="/featherbase/admin/apps" /> app sets no rule for this Table.</span>}
                {info.from === 'app' && !changing && <Button variant="quiet" data-testid="rule-change" onClick={() => setChanging(true)}>Change for this instance</Button>}
                {info.from === 'instance' && !returning && <Button variant="quiet" data-testid="rule-return" onClick={returnToApp}>Return to the app’s rule</Button>}
              </p>
            )}
            <ChoiceCards label="Which rows they read" options={CHOICES.filter((choice) => info.kinds.includes(choice.value))}
              value={draft.kind} onChange={(kind) => change({ kind })} disabled={locked} />
            {!draft.kind && <div data-testid="rule-closed"><Notice tone="caution">Closed: no rule yet. Only System Managers read its rows.</Notice></div>}
            {(info.connected || info.kind === 'settings') && (
              <p className="text-sm text-ink-muted" data-testid="rule-limited">
                {info.connected ? 'A connected Table is read whole or by System Managers only: its rows live on its source.' : 'A Settings Table has one row: it is read whole or by System Managers only.'}
              </p>
            )}
            {!locked && draft.kind === 'own' && (
              <Line label="Also theirs when named in">
                <PickMany label="Also theirs when named in" addLabel="Add a column" value={draft.named} onChange={(named) => change({ named })}
                  options={info.person_columns.map((c) => ({ value: c.name, label: c.label }))} empty="This Table has no column that links to Person." />
              </Line>
            )}
            {!locked && draft.kind === 'places' && (placeKinds.length === 0
              ? <p className="text-sm text-ink-muted" data-testid="no-place-kinds">No app on this instance reads rows by place yet, so there is no kind of place to choose.</p>
              : placeKinds.map((place) => (
                <Line key={place} label={`Their ${place} is in`}>
                  <Select aria-label={`Their ${place} is in`} data-testid={`place-${place}`} wrapperClassName="w-56 max-w-full" value={draft.places[place] ?? ''}
                    onChange={(event) => {
                      const { [place]: _dropped, ...rest } = draft.places
                      change({ places: event.target.value ? { ...rest, [place]: event.target.value } : rest })
                    }}>
                    <option value="">Not read by {place}</option>
                    {info.place_columns.map((c) => <option key={c.name} value={c.name}>{c.label}</option>)}
                  </Select>
                </Line>
              )))}
            {!locked && draft.kind === 'through' && (
              <Line label="The row each row belongs to">
                {info.through_columns.length === 0
                  ? <p className="text-sm text-ink-muted">This Table has no column that links to one other Table.</p>
                  : (
                    <div className="flex flex-wrap items-center gap-3">
                      <Select aria-label="The row each row belongs to" data-testid="through-column" wrapperClassName="w-56 max-w-full" value={draft.through}
                        onChange={(event) => change({ through: event.target.value })}>
                        <option value="">Choose a column</option>
                        {info.through_columns.map((c) => <option key={c.name} value={c.name}>{c.label}</option>)}
                      </Select>
                      {target(draft.through) && <span className="text-sm text-ink-muted" data-testid="through-target">a row of <TableLink table={target(draft.through)!.table} label={target(draft.through)!.name} /></span>}
                    </div>
                  )}
              </Line>
            )}
            {!locked && draft.kind && NARROWING.includes(draft.kind) && wholeFor}
            {refusal}
            {draft.kind && (
              <p className="rounded-control bg-fill px-3 py-2.5 text-sm text-ink" data-testid="rule-words">
                <span className="font-medium">In words: </span>
                <Sentence parts={rowRuleSentence(ruleOf(draft), { column, target })} renderRecord={(record) => <Rec table={record.table} rowId={record.row} name={record.name} />} />
              </p>
            )}
          </>
        )}
      </Section>

      <Section number={3} title="Further limits" note="shown here, edited where they live" testid="access-limits">
        <p className="text-sm text-ink" data-testid="limit-scope">
          <span className="text-ink-muted">Data Scope: </span>
          {info.limits.data_scope_people === 0 ? 'none on this Table.' : (
            <>
              <ListLink table="Data Scope" testid="limit-scope-link" filters={[['allow_table', 'in', info.limits.data_scope_tables]]}>
                limits {fmtCount(info.limits.data_scope_people)} {info.limits.data_scope_people === 1 ? 'person' : 'people'}
              </ListLink> on this Table.
            </>
          )}
        </p>
        <p className="text-sm text-ink" data-testid="limit-shares">
          <span className="text-ink-muted">Shares: </span>
          {info.limits.shared_rows === 0 ? 'none.' : (
            <>
              <ListLink table="Share" testid="limit-shares-link" filters={[['share_table', '=', info.table]]}>
                {fmtCount(info.limits.shared_rows)} {info.limits.shared_rows === 1 ? 'row' : 'rows'} shared with {fmtCount(info.limits.shared_people)} {info.limits.shared_people === 1 ? 'person' : 'people'}
              </ListLink>.
            </>
          )}
        </p>
        <p className="text-sm text-ink" data-testid="limit-policy">
          <span className="text-ink-muted">App policy: </span>
          {!policy ? 'none.' : (
            <>
              only those holding {policyRoles} reach this Table. A System Manager needs one of these roles too.
              {policy.shared && ` They read the rows marked ${policy.shared} and the rows they created.`}
              {policy.follows && (policy.shared
                ? ` A row with a ${policy.follows} is read as that row is.`
                : ` A row is read as its ${policy.follows} is.`)}
            </>
          )}
        </p>
      </Section>
      {dirty && <UnsavedBar onSave={() => void save()} saving={saving} disabled={saving} />}
      <LeaveQuestion guard={leaveGuard} body="Your changes to this Table’s access haven’t been saved." />
    </div>
  )
}
