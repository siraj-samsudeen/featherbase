import { useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Chip, ChoiceChip, DrillPane, Notice, PaneSection, SearchInput, cx, fmtInstantIST, inputClasses } from '@featherbase/shop-floor'
import { api } from '../lib/api'

// #1173: one waiting request in a drawer beside the Waiting for access list.
// Laid out for the decision, top to bottom: who it is and what they asked
// for; what they already have; what to give — the roles people in the same
// job hold first, the rest behind a search — and a sticky footer that names
// what Approve will give before it is pressed. Decline needs a reason;
// Dismiss is for a false alarm. The server decides who may act (System
// Managers) and re-checks everything picked.

interface Choice { id: string; label: string; group?: string; given?: boolean }
interface AppSection {
  app: string; title: string; about: { label: string; value: string }[]; choices: Choice[]; problem?: string
  /** The app's role that comes with anything given here, because they can't open the app yet. */
  opener?: string | null
}
export interface RequestDetails {
  id: string
  app: string
  app_name: string
  asked_at: string
  declined: { at: string; by: string; by_name: string | null; reason: string } | null
  person: { id: string; full_name: string | null; email: string | null }
  sign_ins: { method: string; sign_in_name: string }[]
  roles_held: string[]
  /** Roles System Settings gives everyone who signs in. */
  roles_for_everyone?: string[]
  role_choices: string[]
  role_hints: Record<string, number>
  apps: AppSection[]
}
interface Approved { given: string[]; failed: { label: string; problem: string }[]; open: boolean }

export const FULL_ADMIN = 'System Manager'

/** A list longer than this gets a search box and scrolls. */
const LONG = 8

/** When it happened, as the platform shows a moment: DD-Mon-YYYY HH:MM IST. */
const day = (iso: string) => fmtInstantIST(new Date(iso))

const choiceKey = (app: string, choice: string) => `${app}\u0000${choice}`
const matches = (text: string, query: string) => !query.trim() || text.toLowerCase().includes(query.trim().toLowerCase())

export function AccessRequestDrawer({ id, onClose, onDone, wide = false }: {
  id: string
  onClose: () => void
  /** Shown on its own, the width of the page, rather than beside the list. */
  wide?: boolean
  /** The request was decided and has left this view; `message` says how. */
  onDone: (message: string) => void
}) {
  const queryClient = useQueryClient()
  const details = useQuery({ queryKey: ['access-request', id], gcTime: 0, queryFn: () => api.get<RequestDetails>(`/api/access_request/${encodeURIComponent(id)}`) })
  const [roles, setRoles] = useState<string[]>([])
  const [grants, setGrants] = useState<string[]>([])
  const [confirming, setConfirming] = useState(false)
  const [declining, setDeclining] = useState(false)
  const [dismissing, setDismissing] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [partly, setPartly] = useState<Approved | null>(null)

  const data = details.data
  const name = data ? data.person.full_name || data.person.email || 'Someone' : 'Access request'

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ['list', 'Access Request'] })
    await queryClient.invalidateQueries({ queryKey: ['waiting-for-access-count'] })
  }

  async function run<T>(step: () => Promise<T>): Promise<T | undefined> {
    setBusy(true)
    setProblem(null)
    try { return await step() } catch (error) {
      setProblem(error instanceof Error ? error.message : 'That did not go through. Try again.')
      return undefined
    } finally { setBusy(false) }
  }

  // Approve shows only once the request has loaded.
  async function approve() {
    if (roles.includes(FULL_ADMIN) && !confirming) { setConfirming(true); return }
    const picked = grants.map((key) => { const [app, choice] = key.split('\u0000'); return { app, choice } })
    const answer = await run(() => api.post<Approved>(`/api/access_request/${encodeURIComponent(id)}/approve`, {
      roles, grants: picked, ...(roles.includes(FULL_ADMIN) ? { confirm_full_admin: true } : {}),
    }))
    if (!answer) return
    await refresh()
    // Once they can open it the request has gone: say what was given, and anything refused.
    if (answer.open) {
      const refused = answer.failed.length ? `. Not given: ${answer.failed.map((f) => `${f.label} (${f.problem})`).join(', ')}` : ''
      onDone(`Access given to ${name}: ${answer.given.join(', ')}${refused}`)
      return
    }
    setRoles([]); setGrants([]); setConfirming(false); setPartly(answer)
    await details.refetch()
  }

  async function decline() {
    const done = await run(() => api.post(`/api/access_request/${encodeURIComponent(id)}/decline`, { reason }))
    if (done === undefined) return
    await refresh()
    onDone(`Declined ${name}'s request`)
  }

  async function dismiss() {
    const done = await run(() => api.post(`/api/access_request/${encodeURIComponent(id)}/dismiss`, {}))
    if (done === undefined) return
    await refresh()
    onDone(`Dismissed ${name}'s request`)
  }

  const toggleRole = (role: string) => { setRoles((list) => list.includes(role) ? list.filter((r) => r !== role) : [...list, role]); setConfirming(false) }
  const toggleGrant = (key: string) => setGrants((list) => list.includes(key) ? list.filter((k) => k !== key) : [...list, key])

  // Roles that come with what is picked: an app's opener, once something
  // from that app is picked, unless it is ticked as a role already.
  const comesWith = useMemo(() => [...new Set((data?.apps ?? [])
    .filter((section) => section.opener && grants.some((key) => key.startsWith(`${section.app}\u0000`)))
    .map((section) => section.opener!))].filter((role) => !roles.includes(role)), [data, grants, roles])

  // Picked app choices by key, for the footer's summary.
  const choiceLabels = useMemo(() => {
    const labels = new Map<string, string>()
    for (const section of data?.apps ?? []) for (const choice of section.choices)
      labels.set(choiceKey(section.app, choice.id), choice.group ? `${choice.group}: ${choice.label}` : choice.label)
    return labels
  }, [data])

  return (
    // Its own height, short of the screen's bottom, so the sticky action row
    // (and the Decline or Dismiss question in it) is always in view.
    <div data-testid="access-request-drawer" className={cx('@container flex min-h-0 flex-col', wide ? 'max-h-[calc(100dvh-6rem)] overflow-hidden rounded-lg' : 'max-h-[calc(100dvh-8rem)]')}>
      <DrillPane kind="Access request" title={name} onClose={onClose} place="right">
        {details.isPending && <p className="text-sm text-ink-subtle">Loading…</p>}
        {details.isError && <Notice tone="negative">{details.error instanceof Error ? details.error.message : 'Could not load this request'}</Notice>}
        {data && (
          <div className="flex flex-col gap-5">
            <Who data={data} />
            <AlreadyHas data={data} />

            <PaneSection title="Give access">
              <div className="flex flex-col gap-4">
                <RolePicker data={data} picked={roles} busy={busy} onToggle={toggleRole} />
                {data.apps.map((section) => (
                  <AppPicker key={section.app} section={section} picked={grants} busy={busy} onToggle={toggleGrant} />
                ))}
              </div>
            </PaneSection>

            <div className="sticky bottom-0 -mx-4 flex flex-col gap-2 border-t border-border bg-surface px-4 py-3">
              {partly && (
                <Notice tone={partly.failed.length ? 'negative' : 'caution'}>
                  <span data-testid="request-partly">
                    {partly.given.length ? `Given: ${partly.given.join(', ')}. ` : ''}
                    {partly.failed.map((f) => `${f.label}: ${f.problem}. `).join('')}
                    {!partly.open && `Given, but this doesn't open ${data.app} yet.`}
                  </span>
                </Notice>
              )}
              {confirming && <Notice tone="caution"><span data-testid="full-admin-confirm">System Manager gives full admin access to everything in Featherbase. Approve again to confirm.</span></Notice>}
              {problem && <Notice tone="negative"><span data-testid="request-problem">{problem}</span></Notice>}

              {declining ? (
                <div className="flex flex-col gap-2" data-testid="decline-form">
                  <label className="flex flex-col gap-1 text-sm font-semibold">
                    Why is it declined?
                    <textarea className={inputClasses()} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="decline-reason"
                      placeholder="Only admins see the reason" />
                  </label>
                  <div className="flex gap-2">
                    <Button variant="danger" onClick={decline} disabled={!reason.trim()} loading={busy} data-testid="decline-confirm">Decline</Button>
                    <Button variant="quiet" onClick={() => { setDeclining(false); setReason('') }}>Cancel</Button>
                  </div>
                </div>
              ) : dismissing ? (
                <div className="flex flex-wrap items-center gap-2" data-testid="dismiss-confirm-row">
                  <span className="text-sm">Dismiss? It comes back if they open {data.app} again.</span>
                  <Button variant="danger" onClick={dismiss} loading={busy} data-testid="dismiss-confirm">Dismiss</Button>
                  <Button variant="quiet" onClick={() => setDismissing(false)}>Cancel</Button>
                </div>
              ) : (
                <>
                  <div className="text-sm" data-testid="request-picked">
                    {roles.length || grants.length ? (
                      <div className="flex flex-col gap-1.5">
                        <span className="text-ink-subtle">Approve gives</span>
                        <div className="flex flex-wrap gap-1.5">
                          {roles.map((role) => (
                            <ChoiceChip key={`role-${role}`} picked onToggle={() => toggleRole(role)}
                              className={role === FULL_ADMIN ? 'text-negative' : undefined}>{role}</ChoiceChip>
                          ))}
                          {grants.map((key) => (
                            <ChoiceChip key={key} picked onToggle={() => toggleGrant(key)}>{choiceLabels.get(key) ?? key}</ChoiceChip>
                          ))}
                          {comesWith.map((role) => (
                            <span key={`with-${role}`} data-testid="comes-with" title="They can't open this app yet, so this role comes with what you picked">
                              <Chip hue="grey" compact>{role} · needed to open it</Chip>
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : <span className="text-ink-subtle">Pick a role or a report above to approve.</span>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" onClick={approve} disabled={!roles.length && !grants.length} loading={busy} data-testid="request-approve">
                      {confirming ? 'Confirm and approve' : 'Approve'}
                    </Button>
                    {!data.declined && <Button onClick={() => setDeclining(true)} disabled={busy} data-testid="request-decline">Decline…</Button>}
                    <Button variant="quiet" onClick={() => setDismissing(true)} disabled={busy} data-testid="request-dismiss">Dismiss…</Button>
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </DrillPane>
    </div>
  )
}

/** Who asked, for what and when, and what the apps say about them (job, site). */
function Who({ data }: { data: RequestDetails }) {
  const facts = [
    ...(data.person.email ? [{ label: 'Email', value: data.person.email }] : []),
    ...data.sign_ins.map((s) => ({ label: 'Signs in with', value: `${s.method} · ${s.sign_in_name}` })),
    ...data.apps.flatMap((a) => a.about),
  ]
  return (
    <section className="flex flex-col gap-3 rounded-lg bg-subtle p-3">
      <p className="text-sm" data-testid="request-asked">
        Asked for <strong>{data.app}</strong> on {day(data.asked_at)}
      </p>
      {facts.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm" data-testid="request-who">
          {facts.map((fact, i) => (
            <div key={`${fact.label}-${i}`} className="contents">
              <dt className="text-ink-subtle">{fact.label}</dt>
              <dd className="min-w-0 break-words font-medium">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {data.declined && (
        <Notice tone="caution"><span data-testid="request-declined">Declined on {day(data.declined.at)} by {data.declined.by_name || data.declined.by}: {data.declined.reason}</span></Notice>
      )}
    </section>
  )
}

/** What they hold already: their roles, the ones everyone gets, and what each app has given. */
function AlreadyHas({ data }: { data: RequestDetails }) {
  const everyone = data.roles_for_everyone ?? []
  const own = data.roles_held.filter((role) => !everyone.includes(role))
  const given = data.apps.flatMap((a) => a.choices.filter((c) => c.given).map((c) => ({ key: `${a.app}-${c.id}`, label: c.label })))
  return (
    <PaneSection title="Already has">
      <div className="flex flex-wrap gap-1.5 text-sm" data-testid="request-has">
        {own.map((role) => <Chip key={role} hue="green" compact>{role}</Chip>)}
        {everyone.map((role) => <Chip key={role} hue="grey" compact>{role} · everyone has it</Chip>)}
        {given.map((g) => <Chip key={g.key} hue="green" compact>{g.label}</Chip>)}
        {!own.length && !everyone.length && !given.length && <span className="text-ink-subtle">Nothing yet</span>}
      </div>
    </PaneSection>
  )
}

function Tick({ label, checked, disabled, onChange, hint, warn }: {
  label: string; checked: boolean; disabled: boolean; onChange: () => void; hint?: string; warn?: string
}) {
  return (
    <li className="text-sm">
      <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-0.5 hover:bg-fill">
        <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} />
        <span className="min-w-0 flex-1">{label}</span>
        {warn && <span className="text-xs font-semibold text-negative" data-testid="full-admin-warning">{warn}</span>}
        {hint && <span className="shrink-0 text-xs text-ink-subtle" data-testid="role-hint">{hint}</span>}
      </label>
    </li>
  )
}

const hintText = (n: number) => `${n === 1 ? '1 other' : `${n} others`} in this job ${n === 1 ? 'holds' : 'hold'} it`

/** Roles they don't hold: the ones their job's peers hold first, the rest behind a toggle and a search. */
function RolePicker({ data, picked, busy, onToggle }: { data: RequestDetails; picked: string[]; busy: boolean; onToggle: (role: string) => void }) {
  const [showAll, setShowAll] = useState(false)
  const [query, setQuery] = useState('')
  const held = new Set([...data.roles_held, ...(data.roles_for_everyone ?? [])])
  const open = data.role_choices.filter((role) => !held.has(role))
  const suggested = open.filter((role) => data.role_hints[role]).sort((a, b) => data.role_hints[b] - data.role_hints[a])
  const rest = open.filter((role) => !data.role_hints[role])
  // With nothing to suggest, every role shows straight away.
  const restShown = showAll || !suggested.length
  const restFiltered = rest.filter((role) => matches(role, query))
  const tick = (role: string) => (
    <Tick key={role} label={role} checked={picked.includes(role)} disabled={busy} onChange={() => onToggle(role)}
      hint={data.role_hints[role] ? hintText(data.role_hints[role]) : undefined}
      warn={role === FULL_ADMIN && picked.includes(role) ? 'Gives full admin access' : undefined} />
  )
  return (
    <div className="flex flex-col gap-2" data-testid="request-roles">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">Roles</h4>
      {suggested.length > 0 && (
        <div className="flex flex-col gap-1" data-testid="roles-suggested">
          <span className="text-xs text-ink-subtle">Suggested — held by others in the same job</span>
          <ul className="grid gap-x-4 @xl:grid-cols-2">{suggested.map(tick)}</ul>
        </div>
      )}
      {rest.length > 0 && (restShown ? (
        <div className="flex flex-col gap-1.5">
          {suggested.length > 0 && <span className="text-xs text-ink-subtle">Other roles</span>}
          {rest.length > LONG && <SearchInput placeholder="Find a role" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find a role" />}
          <ul className={cx('grid gap-x-4 @xl:grid-cols-2', rest.length > LONG && 'max-h-60 overflow-y-auto')}>
            {restFiltered.map(tick)}
            {!restFiltered.length && <li className="px-1 text-sm text-ink-subtle">No role matches</li>}
          </ul>
        </div>
      ) : (
        <Button variant="quiet" className="self-start" onClick={() => setShowAll(true)} data-testid="roles-show-all">
          Other roles ({rest.length})
        </Button>
      ))}
      {!open.length && <p className="text-sm text-ink-subtle">They hold every role already.</p>}
    </div>
  )
}

/** What one app can give: what they don't have yet, by group, searchable when long. */
function AppPicker({ section, picked, busy, onToggle }: { section: AppSection; picked: string[]; busy: boolean; onToggle: (key: string) => void }) {
  const [query, setQuery] = useState('')
  const open = section.choices.filter((c) => !c.given)
  const shown = open.filter((c) => matches(`${c.group ?? ''} ${c.label}`, query))
  const groups = [...new Set(shown.map((c) => c.group ?? ''))]
  return (
    <div className="flex flex-col gap-2" data-testid={`request-app-${section.app}`}>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">{section.title}</h4>
      {section.problem && <Notice tone="caution">{section.problem}</Notice>}
      {open.length > LONG && <SearchInput placeholder={`Find in ${section.title}`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label={`Find in ${section.title}`} />}
      <div className={cx('flex flex-col gap-2', open.length > LONG && 'max-h-72 overflow-y-auto')}>
        {groups.map((group) => {
          const items = shown.filter((c) => (c.group ?? '') === group)
          return (
            <div key={group || 'none'} className="flex flex-col gap-0.5">
              {group && groups.length > 1 && <span className="text-xs text-ink-subtle">{group}s · {items.length}</span>}
              <ul className="grid gap-x-4 @xl:grid-cols-2">
                {items.map((choice) => {
                  const key = choiceKey(section.app, choice.id)
                  return <Tick key={choice.id} label={choice.label} checked={picked.includes(key)} disabled={busy} onChange={() => onToggle(key)} />
                })}
              </ul>
            </div>
          )
        })}
        {!shown.length && !section.problem && (
          <p className="px-1 text-sm text-ink-subtle">{open.length ? 'Nothing matches' : 'They have everything here already.'}</p>
        )}
      </div>
    </div>
  )
}
