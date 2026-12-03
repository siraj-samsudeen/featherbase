// #1173: a System Manager acts on one waiting request from the Waiting for
// access page: approve it with roles and the access apps give, decline it
// with a reason, or dismiss a false alarm. Roles go through the Person save
// (System Manager only, like editing them by hand); an app's access goes
// through the app's own declared action, under its own rules, so a grant here
// never gives more than the admin could give elsewhere. Each decision is one
// activity row. Nothing is mailed: the platform sends no mail on grant.
import { z } from 'zod'
import { sql } from './db'
import { AppError, errorMessage } from './errors'
import { logActivity } from './audit'
import { saveDoc } from './document'
import { assertSystemManager } from './permissions'
import { listInstalledApps } from './apps'
import { accessGrantApps, runGrant } from './runtime-packages'
import { canOpen, settleAccessRequests } from './waiting-for-access'

/** Roles every person holds, or nobody can be given: never offered. */
const NOT_GIVEN = ['Administrator', 'All', 'Guest'] as const
export const FULL_ADMIN = 'System Manager'

const choiceSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
  group: z.string().max(60).optional(),
  given: z.boolean().optional(),
  payload: z.record(z.string(), z.string()),
}).strict()
const optionsSchema = z.object({
  about: z.array(z.object({ label: z.string().max(60), value: z.string().max(200) }).strict()).max(20).optional(),
  peers: z.array(z.string()).max(2000).optional(),
  choices: z.array(choiceSchema).max(500),
}).strict()
type Options = z.infer<typeof optionsSchema>

/** An activity line cut to the 140 characters its column holds. */
const fitActivity = (line: string) => line.length > 140 ? `${line.slice(0, 139)}…` : line

const reject = (message: string): never => { throw new AppError('ValidationError', message) }

async function requestRow(id: string) {
  await settleAccessRequests()
  const [row] = await sql`select row_id, person, app, app_name, created_at, declined_at, declined_by, declined_reason
    from access_request where row_id = ${id}`
  if (!row) throw new AppError('NotFoundError', 'That request is no longer waiting')
  return row
}

async function heldRoles(person: string): Promise<string[]> {
  return (await sql`select role from has_role where parent = ${person} and parenttype = 'Person' order by role`).map((r) => String(r.role))
}

/** #923: the roles System Settings gives everyone who signs in: held by
 *  everyone, so never given here. */
async function rolesForEveryone(): Promise<string[]> {
  return (await sql`select distinct ro.row_id from single_value s, regexp_split_to_table(s.value, E'\n') r
    join role ro on ro.row_id = btrim(r)
    where s.table_name = 'System Settings' and s.field = 'everyone_roles' and ro.row_id not in ${sql([...NOT_GIVEN, FULL_ADMIN])}
    order by 1`).map((r) => String(r.row_id))
}

async function roleChoices(): Promise<string[]> {
  return (await sql`select row_id from role where row_id not in ${sql([...NOT_GIVEN])}
    and not coalesce(disabled, false) and retired_at is null order by row_id`).map((r) => String(r.row_id))
}

/** The installed, running apps that declare how their access is given. */
async function grantApps() {
  const running = new Set((await listInstalledApps()).filter((app) => app.active).map((app) => app.name))
  return accessGrantApps().filter((grant) => running.has(grant.app))
}

async function optionsOf(grant: { app: string; read: string }, person: string, user: string): Promise<Options> {
  const parsed = optionsSchema.safeParse(await runGrant(grant.app, 'read', grant.read, { payload: { person } }, user))
  if (!parsed.success) throw new Error(`${grant.app}.${grant.read} answered in an unexpected shape`)
  return parsed.data
}

/** The app's opener role when anything given from its section needs it to
 *  reach them: they can't open the app yet and don't hold it. Else null. */
async function openerFor(grant: { app: string; opener?: string }, person: string, holds: string[]): Promise<string | null> {
  if (!grant.opener || holds.includes(grant.opener)) return null
  return (await canOpen(person, grant.app)) ? null : grant.opener
}

/** Everything the drawer shows for one request. */
export async function accessRequestDetails(id: string, user: string) {
  await assertSystemManager(user)
  const row = await requestRow(id)
  const person = String(row.person)
  const [p] = await sql`select row_id, full_name, email from person where row_id = ${person}`
  const signIns = await sql`select coalesce(m.label, m.row_id) as method, coalesce(i.sign_in_name, i.email) as sign_in_name
    from sign_in_identity i join sign_in_method m on m.row_id = i.method
    where i.person_id = ${person} and i.ended_at is null and i.subject is not null order by i.linked_at`
  const apps = []
  const peers = new Set<string>()
  const holds = [...await heldRoles(person), ...await rolesForEveryone()]
  for (const grant of await grantApps()) {
    const opener = await openerFor(grant, person, holds)
    try {
      const options = await optionsOf(grant, person, user)
      for (const peer of options.peers ?? []) if (peer !== person) peers.add(peer)
      apps.push({ app: grant.app, title: grant.title, about: options.about ?? [], choices: options.choices, opener })
    } catch (error) {
      console.warn(JSON.stringify({ event: 'access_grant_options_failed', app: grant.app, error: errorMessage(error) }))
      apps.push({ app: grant.app, title: grant.title, about: [], choices: [], problem: `Couldn't load what ${grant.title} can give`, opener })
    }
  }
  const hints: Record<string, number> = {}
  if (peers.size)
    for (const r of await sql`select role, count(distinct parent)::int as n from has_role
      where parenttype = 'Person' and parent in ${sql([...peers])} group by role`)
      hints[String(r.role)] = Number(r.n)
  let declined = null
  if (row.declined_at) {
    const [by] = await sql`select full_name from person where row_id = ${row.declined_by}`
    declined = { at: new Date(row.declined_at as string).toISOString(), by: String(row.declined_by), by_name: by?.full_name ?? null, reason: String(row.declined_reason ?? '') }
  }
  return {
    id: String(row.row_id), app: String(row.app), app_name: String(row.app_name),
    asked_at: new Date(row.created_at as string).toISOString(), declined,
    person: { id: person, full_name: p?.full_name ?? null, email: p?.email ?? null },
    sign_ins: signIns.map((s) => ({ method: String(s.method), sign_in_name: String(s.sign_in_name ?? '') })),
    roles_held: await heldRoles(person),
    roles_for_everyone: await rolesForEveryone(),
    role_choices: await roleChoices(),
    role_hints: hints,
    apps,
  }
}

const approveSchema = z.object({
  roles: z.array(z.string()).max(50).optional(),
  grants: z.array(z.object({ app: z.string(), choice: z.string() }).strict()).max(100).optional(),
  confirm_full_admin: z.boolean().optional(),
}).strict()

/** Approve: give the roles picked and each app choice picked. Returns what
 *  was given, what an app refused, and whether the person can now open the
 *  app they asked for (when they can, the request has gone). */
export async function approveAccessRequest(id: string, user: string, body: unknown) {
  await assertSystemManager(user)
  const parsed = approveSchema.safeParse(body ?? {})
  if (!parsed.success) reject('Expected { roles, grants }')
  const { roles = [], grants = [], confirm_full_admin: confirmed } = parsed.data!
  const row = await requestRow(id)
  const person = String(row.person)
  const held = [...await heldRoles(person), ...await rolesForEveryone()]
  const offered = await roleChoices()
  const unknown = roles.filter((role) => !offered.includes(role))
  if (unknown.length) reject(`These roles can't be given: ${unknown.join(', ')}`)
  const newRoles = [...new Set(roles.filter((role) => !held.includes(role)))]
  if (newRoles.includes(FULL_ADMIN) && confirmed !== true) reject('System Manager gives full admin access: confirm it to give it')

  // Each app choice is looked up afresh among what the app offers this
  // person, so only an offered payload is ever sent, plus the person.
  const apps = await grantApps()
  const picked: { grant: (typeof apps)[number]; choice: z.infer<typeof choiceSchema> }[] = []
  const optionsByApp = new Map<string, Options>()
  for (const { app, choice } of grants) {
    const grant = apps.find((g) => g.app === app)
    if (!grant) reject(`${app} gives no access from here`)
    if (!optionsByApp.has(app)) optionsByApp.set(app, await optionsOf(grant!, person, user))
    const found = optionsByApp.get(app)!.choices.find((c) => c.id === choice)
    if (!found) reject(`${grant!.title} offers no such choice`)
    if (!found!.given && !picked.some((p) => p.grant.app === app && p.choice.id === choice)) picked.push({ grant: grant!, choice: found! })
  }
  if (!newRoles.length && !picked.length) reject('Pick a role or something else to give that they do not have yet')

  // Something given from an app they can't open yet brings the app's opener
  // role, so what they were given is something they can reach.
  for (const grant of new Set(picked.map((p) => p.grant))) {
    const opener = await openerFor(grant, person, held)
    if (opener && offered.includes(opener) && !newRoles.includes(opener)) newRoles.push(opener)
  }

  if (newRoles.length) {
    const [p] = await sql`select updated_at from person where row_id = ${person}`
    const existing = await sql`select row_id, role from has_role where parent = ${person} and parenttype = 'Person' order by position, row_id`
    await saveDoc('Person', {
      row_id: person, updated_at: p.updated_at,
      roles: [...existing.map((r) => ({ row_id: String(r.row_id), role: String(r.role) })), ...newRoles.map((role) => ({ role }))],
    }, user)
  }
  const given: string[] = [...newRoles]
  const failed: { label: string; problem: string }[] = []
  const appLines: string[] = []
  for (const { grant, choice } of picked) {
    const label = `${grant.title}: ${choice.group ? `${choice.group} ` : ''}${choice.label}`
    try {
      await runGrant(grant.app, 'action', grant.action, { idempotencyKey: `access-request:${id}:${grant.app}:${choice.id}`, payload: { ...choice.payload, person } }, user)
      given.push(label)
      appLines.push(label)
    } catch (error) {
      failed.push({ label, problem: error instanceof AppError ? error.message : 'It did not go through' })
    }
  }
  // One activity row per thing given: the operation column holds 140
  // characters, and one line listing several reports overflowed it and
  // failed the whole approve.
  for (const part of [...newRoles.map((role) => `roles ${role}`), ...appLines])
    await logActivity(user, fitActivity(`access_granted for ${person} in ${row.app_name}: ${part}`))
  const open = await canOpen(person, String(row.app_name))
  if (given.length) await recordApproval({ row, person, user, roles: newRoles, access: appLines, failed, open, apps, optionsByApp })
  await settleAccessRequests()
  return { given, failed, open }
}

/** The Approved tab's row: who was given what, what the apps said about them
 *  then (their job, site and section), who approved it. */
async function recordApproval({ row, person, user, roles, access, failed, open, apps, optionsByApp }: {
  row: Record<string, unknown>; person: string; user: string; roles: string[]; access: string[]
  failed: { label: string; problem: string }[]; open: boolean
  apps: Awaited<ReturnType<typeof grantApps>>; optionsByApp: Map<string, Options>
}) {
  const about: string[] = []
  for (const grant of apps) {
    let options = optionsByApp.get(grant.app)
    if (!options) options = await optionsOf(grant, person, user).catch(() => undefined)
    for (const line of options?.about ?? []) about.push(`${line.label}: ${line.value}`)
  }
  const [p] = await sql`select email from person where row_id = ${person}`
  await sql`insert into access_approval (row_id, person, email, app, app_name, about, roles_given, access_given, refused, opens, approved_by, created_by, updated_by)
    values (substr(md5(random()::text || clock_timestamp()::text), 1, 10), ${person}, ${p?.email ?? null}, ${String(row.app)}, ${String(row.app_name)},
      ${about.join(' · ') || null}, ${roles.join(', ') || null}, ${access.join(', ') || null},
      ${failed.map((f) => `${f.label} (${f.problem})`).join(', ') || null}, ${open}, ${user}, ${user}, ${user})`
}

/** Decline with a reason: the request stays, marked declined. */
export async function declineAccessRequest(id: string, user: string, body: unknown) {
  await assertSystemManager(user)
  const reason = typeof (body as { reason?: unknown })?.reason === 'string' ? String((body as { reason: string }).reason).trim() : ''
  if (!reason) reject('Say why it is declined')
  if (reason.length > 500) reject('Keep the reason under 500 characters')
  const row = await requestRow(id)
  await sql`update access_request set declined_at = now(), declined_by = ${user}, declined_reason = ${reason},
    updated_at = now(), updated_by = ${user} where row_id = ${id}`
  await logActivity(user, fitActivity(`access_declined for ${row.person} in ${row.app_name}: ${reason}`))
  return { declined: id }
}

/** Dismiss a request that needs nothing: it goes, and opening the app again
 *  is a fresh request. */
export async function dismissAccessRequest(id: string, user: string) {
  await assertSystemManager(user)
  const row = await requestRow(id)
  await sql`delete from access_request where row_id = ${id}`
  await logActivity(user, `access_dismissed for ${row.person} in ${row.app_name}`)
  return { dismissed: id }
}
