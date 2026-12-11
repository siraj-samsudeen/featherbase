import { getSystemSettings } from './settings'
import { grantWords } from './app-permission-format'
import { readFile, readdir, realpath, stat } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { z } from 'zod'
import { appPermissionSchema, registerApp, forgetRuntimePackages, listInstalledApps, suspendRuntimeApp, loadInstalledApps, provisionGrants, syncAppJobs, type AppManifest } from './apps'
import { applyJobPlan, bindAppJobs, jobsDeclaration, planJobChanges, validateAppJobs } from './app-jobs'
import { PLATFORM_ROLES, getRoles, hasPermission } from './permissions'
import { tableAccessPolicy } from './mandatory-access'
import { AppError, errorMessage } from './errors'
import { NOT_WHILE_ACTING, actingAs } from './view-as-context'
import { appOperation, provisionApp, withAppIdentity } from './app-lifecycle'
import { WHY_DEFAULT_LABEL, WHY_LABEL, APP_ACCENTS, APP_TAB_ICONS, SIDEBAR_ICONS, SIDEBAR_LABEL_MAX, isSidebarAddress, namesDefaultPiece, sidebarSectionsUnder, APP_TAB_LABEL_MAX, APP_TAB_PATH, RESERVED_APP_ROOTS, appHref, appTabLinks, type SidebarSection, type AppScopeProvider, type AppScopeResolver, type AppProductAuthorizer, type AppOperationDeclaration, type RuntimeActionHandler, type RuntimeReadHandler, type RuntimeJobHandler } from 'shared'
import { callerDocuments, callerRoles, executeRuntimeAction, executeRuntimeRead, type DeclaredOperations, linkedTables } from './runtime-actions'
import { approvalTypesDeclaration, baseTablesDeclaration, baseTablesReader } from './change-proposals'
import { actionDeclaration, readDeclaration, scopeProviderDeclaration, validateOperationFacts, freezeJson, type DeclaredAppOperation } from './app-access'
import type { ScopeProviderBinding } from './person-scope'
import { loadAppSetup, secretEntries, secretsDeclaration, settingsDeclaration } from './app-settings'
import { roleDefaultsDeclaration, validateRoleDefaults } from './app-role-bindings'
import { datasetsDeclaration, forgetAppDatasets, registerAppDatasets } from './app-datasets'
import { scopedTablesDeclaration, validateScopedTables } from './app-scoped-tables'
import { appCopyTables, forgetAppCopies, registerAppCopies, syncAppCopies, validateAppCopies } from './read-only-copy'
import { glossaryDeclaration, syncAppGlossary, validateGlossary } from './glossary'
import { sql, withTransaction, usingTransaction } from './db'
import { logActivity } from './audit'
import { appDeclaring, registerAppTables } from './app-own-tables'
import { adoptionLine, type Adoption } from './table-adoption'
import { getMeta, invalidateMeta } from './meta'
import { migrationSchema, migrationLedger, packageVersion, validateMigrations, canonical, checksum, compareVersions, applyMigrations, countLosses, describeLoss, refuse, replayForward, sameDeclaration, declaredTableSchema, type DeclaredTable, type Loss, type Operation } from './runtime-migrations'
import { syncDeclaredRows } from './app-reference-rows'
import { afterCommitOf, discardingEffects } from './action-transaction'

// Public v1 hook contract is structural: packages never import core classes.
interface PackageHookContext {
  readonly now: string
  readonly timeZone: string
  row: Record<string, unknown>
  old?: Record<string, unknown>
  user: string
  /** #1217: the writer's roles, read fresh for this save, so a rule can treat writers differently. */
  readonly roles: readonly string[]
  isNew: boolean
  /** #1498: set when Act as Undo retires a row a tester made while acting (the session undone); absent on any other save. */
  readonly undo?: { readonly session: string }
  documents: Pick<import('shared').RuntimeActionContext['documents'], 'get' | 'list' | 'members'>
  /** #1428: the instance Tables the app reads (`baseTables.read`), only the declared columns, read-only. */
  readonly baseTables: import('shared').BaseTablesHelper
  reject(message: string, fields?: Record<string, string>): never
}
type Validator = (context: PackageHookContext) => void | Promise<void>
type DestructiveGuard = (context: Pick<PackageHookContext, 'row' | 'user' | 'isNew' | 'reject'>) => void | Promise<void>

// #551 (ADR 0011): an app names the platform version it was built for, dated by
// month. These are the versions this Featherbase runs apps on.
export const SUPPORTED_PLATFORM_VERSIONS: readonly string[] = ['2026-10']

// #380 task 4.4: the tabs an app's staff move between on a phone, drawn by
// the shared top bar. An extension point with its own version, so the bar can
// change shape without moving the whole manifest.
const tabsDeclaration = z.object({
  version: z.literal(1),
  items: z.array(z.object({
    // Visible characters only: no zero-width or direction-control marks.
    label: z.string().trim().min(1).max(APP_TAB_LABEL_MAX).regex(/^[^\p{C}]*$/u, 'a tab label is visible text').refine(label => /[^\p{Z}]/u.test(label), 'a tab label is visible text'),
    icon: z.enum(APP_TAB_ICONS),
    path: z.string().regex(APP_TAB_PATH, 'a tab path is lower-case segments under the app, like "targets" or "" for its root'),
  }).strict()).min(2).max(5)
    .refine(items => new Set(items.map(item => item.path)).size === items.length, 'each tab opens a path of its own'),
}).strict()

// #1385 (slice 4): the sections an app shows in the shared sidebar, as data.
// The rows that change at run time come from the app's one runtime call
// (setSidebarRows); these are the ones that never change, and the order of all.
const sidebarWords = z.string().trim().min(1).max(SIDEBAR_LABEL_MAX).regex(/^[^\p{C}]*$/u, 'sidebar words are visible text')
  .refine(label => !namesDefaultPiece(label), 'a sidebar row is never named after one of the platform\'s own pieces (Recently Opened, Saved Views, …)')
const sidebarAddress = z.string().refine(isSidebarAddress, 'a sidebar address is a path, or a query or hash on the app\'s page, like "?view=sections" or "#jobs"')
const sidebarChild = z.object({ label: sidebarWords, address: sidebarAddress, count: z.number().int().min(0).optional() }).strict()
const sidebarDeclaration = z.object({
  version: z.literal(1),
  sections: z.array(z.object({
    id: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/, 'a section id is lower-case words joined by -'),
    title: sidebarWords.optional(),
    icon: z.enum(SIDEBAR_ICONS).optional(),
    items: z.array(sidebarChild.extend({
      icon: z.enum(SIDEBAR_ICONS),
      id: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/).optional(),
      initials: z.boolean().optional(),
      // #1385 (slice 5): the app's own roles the row is for; the catalog leaves it out for anyone holding none.
      roles: z.array(z.string().min(1)).min(1).optional(),
      children: z.array(sidebarChild).optional(),
    }).strict()),
  }).strict()).min(1)
    .refine(sections => new Set(sections.map(section => section.id)).size === sections.length, 'each sidebar section has an id of its own'),
}).strict()

// #642 (E4): an outside site the app frames, written as its exact origin:
// https, no wildcard, no path. The URL parser's own origin must read back the
// same text, which refuses a path, a trailing slash, credentials and a
// default port written out.
const frameOrigin = z.string().refine((value) => {
  if (value.includes('*')) return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.origin === value
  } catch {
    return false
  }
}, 'frameOrigins must be absolute https origins, like https://embed.example.com, with no wildcard or path')

// #642 (E8): a control the platform draws in the shared top bar. A picker is
// named by its label, filled from one of the app's reads, and sets one
// query-string key in the app's address.
const barControl = z.object({
  picker: z.string().min(1),
  options: z.string().min(1),
  /** #975: the control stays away from a page whose address carries this key. */
  hiddenWhen: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/).optional(),
  /** #967: address keys this picker's options depend on: its read gets their values as its payload. */
  dependsOn: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/)).optional(),
  sets: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'A bar control sets a query-string key: lower case letters, digits and _, starting with a letter'),
}).strict()

// What a picker's read answers: its options, in order. The value goes into
// the address, so it is text.
const barOptions = z.array(z.object({ value: z.string().min(1), label: z.string().min(1) }).strict())

// #1046: an app's own say in who opens it, on top of its entry Table's
// grants. `gate` names one of its reads, run as the person: only an answer of
// exactly `true` opens the app, and anything else (a refusal, an error, any
// other answer) keeps it closed. `approvers` are app roles told about, and
// shown, the people waiting for access to the app, beside System Managers.
const accessDeclaration = z.object({
  gate: z.string().min(1).optional(),
  approvers: z.array(z.string().min(1)).optional(),
  /** Where on the app's own pages approvers see who is waiting: a query string, like ?view=access. */
  page: z.string().regex(/^\?[a-z0-9_=&-]{1,100}$/).optional(),
  /** #1173: how a System Manager gives this app's own access from the Waiting
   *  for access page. `read` lists what can be given to one person (payload
   *  { person }); `action` gives one of them, with the choice's payload plus
   *  { person }, under the app's own rules. `title` names the section. */
  grant: z.object({
    title: z.string().min(1).max(60),
    read: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
    action: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
    /** One of the app's own roles that opens it. Anything given from this
     *  section brings it along when the person can't open the app yet, so a
     *  report given is a report they can reach. */
    opener: z.string().min(1).optional(),
  }).strict().optional(),
}).strict()

const manifestSchema = z.object({
  manifestVersion: z.literal(1),
  platformVersion: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'platformVersion must be a month, like 2026-10'),
  name: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/),
  title: z.string().min(1),
  // #1236: what the app is for, in one line, and its icon (from the tab icon
  // set), for the app switcher's menu.
  summary: z.string().min(1).max(80).optional(),
  icon: z.enum(APP_TAB_ICONS).optional(),
  // #1237: the app's own page for a row of one of its Tables, as an address
  // with {row} for the row's id ("/tickets/?ticket={row}"). The Featherbase
  // record page of such a row offers "Open in <App>".
  recordPages: z.record(z.string().min(1), z.string().regex(/^\/[^\s]*\{row\}[^\s]*$/, 'a record page is an address of the app with {row} in it')).optional(),
  // #1282 (Why mode): the app explains a record of a Table on its Map, by two of
  // its reads, run as the viewer with { table, row }: `may` answers exactly true
  // when this viewer may have it explained, and `explain` answers the chain.
  why: z.record(z.string().min(1), z.object({
    explain: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
    may: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
    label: z.string().max(40).optional(),
  }).strict()).optional(),
  // #1340: the app describes rows of one of its Tables, by a read run as the viewer with
  // { table, rows, page }: the list's extra columns and Record actions, the record page's
  // header line and Links groups. `previews` names, for an action the list offers as a page,
  // the read that says what it would do before it runs.
  // A Table named here, even with no describer, is Featherbase's to show on its own pages (its list and record
  // page), so someone granted it reaches Featherbase for it although the app has pages of its own.
  records: z.record(z.string().min(1), z.object({
    describe: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/).optional(),
    previews: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,60}$/), z.string().regex(/^[a-z][a-z0-9_]{0,60}$/)).optional(),
  }).strict()).optional(),
  // #1282 C10–C11: sections the app works out about a record of a Table (a Person's apps and reports from their
  // roles), by one of its reads run as the viewer with { table, row }; the record panel draws them.
  // #1282 G1–G6: the areas people pick on the trees: each axis a list of levels,
  // each a Table read by its title and linked to the level above by `parent`,
  // with the words a staff screen says and, where an admin screen says other ones, those.
  areas: z.array(z.object({
    name: z.string().min(1).max(40),
    whole: z.string().min(1).max(40),
    levels: z.array(z.object({
      table: z.string().min(1),
      title: z.string().min(1),
      parent: z.string().min(1).optional(),
      label: z.string().min(1).max(40),
      plural: z.string().min(1).max(40),
      adminLabel: z.string().min(1).max(40).optional(),
      adminPlural: z.string().min(1).max(40).optional(),
      filters: z.array(z.tuple([z.string().min(1), z.literal('='), z.union([z.string(), z.number(), z.boolean()])])).max(4).optional(),
    }).strict()).min(1).max(6),
  }).strict()).max(4).optional(),
  // #1505: each Table may carry `rows`, the fixed rows the app's code relies on.
  tables: z.array(declaredTableSchema).min(1),
  roles: z.array(z.string().min(1)).optional(),
  permissions: z.array(appPermissionSchema).default([]),
  server: z.string().optional(),
  client: z.string().optional(),
  entryTable: z.string(),
  actions: actionDeclaration.optional(),
  reads: readDeclaration.optional(),
  // #559: this app provides people's scope for the instance (one app at most).
  scopeProvider: scopeProviderDeclaration.optional(),
  // #975: the instance Tables the app reads and proposes changes on.
  baseTables: baseTablesDeclaration.optional(),
  // #1191: the kinds of approval its proposals come as; an Approval Type row sets each one's mode.
  approvalTypes: approvalTypesDeclaration.optional(),
  // #620 (E2): what the app reads per instance, and the deployment variables
  // it reads. D4: which of the instance's roles should carry each app role,
  // written as App Role Binding rows once, at install.
  settings: settingsDeclaration.optional(),
  secrets: secretsDeclaration.optional(),
  roleDefaults: roleDefaultsDeclaration.optional(),
  // #625 (E3): the cached datasets the app reads, built by the platform.
  datasets: datasetsDeclaration.optional(),
  // #1454: the app's own Tables its person_scope reads list within the reader's places.
  scopedTables: scopedTablesDeclaration.optional(),
  // #1453: the app's roles everyone the org chart gives a place holds, once the instance turns it on.
  orgChartRoles: z.array(z.string().min(1)).refine((roles) => new Set(roles).size === roles.length, 'Each org chart role is named once').optional(),
  // #642 (E4): the outside sites the app's own pages may frame.
  frameOrigins: z.array(frameOrigin).optional(),
  // #642 (E8): the app's controls in the shared top bar.
  bar: z.array(barControl).optional(),
  // #1046: the app's own gate check and who approves access to it.
  access: accessDeclaration.optional(),
  // #1222: View as. `role` is the app's own role whose holders may view as
  // another person, read-only; `people` is the read that finds and describes
  // people for the picker (payload { q } or { persons }), run as the tester.
  // #1469: `actRole` is the app's own role whose holders act as another person instead: a change
  // they make is the person's, marked with the tester.
  viewAs: z.object({
    role: z.string().min(1),
    people: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/),
    actRole: z.string().min(1).optional(),
  }).strict().optional(),
  // #1469: the app's actions a tester may run while acting as someone. Any other action is refused
  // then, so an action that gives roles or access of the app's own is never listed.
  actAsActions: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,60}$/)).optional(),
  // #1267: who people are to the organisation. `describe` is the read that
  // says, for { persons }, each one's standing (current | left | none), code
  // and jobs; the platform runs it as the app's own actor (person-standing.ts).
  // #1282 C10–C11 (UI owner, #1345): `sections` names the read that works out the Lens's sections about one person
  // ("Apps They Can Open"), beside `describe`, so apps learn one place for what they say about people.
  people: z.object({
    describe: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/).optional(),
    sections: z.string().regex(/^[a-z][a-z0-9_]{0,60}$/).optional(),
  }).strict().optional(),
  tabs: tabsDeclaration.optional(),
  sidebar: sidebarDeclaration.optional(),
  // #941 (ADR 0019): the app's accent, one of the platform's named set. Any
  // text is accepted here so the app is still found; installing (or upgrading
  // to) an accent outside the set is refused, naming the accents there are.
  accent: z.string().optional(),
  // #629: the app's glossary terms, written under the app at install and
  // upgrade.
  glossary: glossaryDeclaration.optional(),
  // #700: the app's scheduled jobs, each run as its own system actor holding
  // only the grants it declares.
  jobs: jobsDeclaration.optional(),
  migrations: z.array(migrationSchema).default([]),
  // #938: what changed in each version, newest first, written by hand and
  // shown to System Managers on Admin → Apps. "#123" in a change links to
  // that issue.
  releaseNotes: z.array(z.object({
    version: z.string().min(1),
    changes: z.array(z.string().min(1)).min(1),
  }).strict()).optional(),
}).strict()

interface RuntimePackage {
  name: string
  title: string
  entryTable: string
  clientRoot?: string
  actions?: DeclaredOperations
  reads?: DeclaredOperations<RuntimeReadHandler>
  scopeProvider?: ScopeProviderBinding
  root: string
  version: string
  digest: string
  manifest: z.infer<typeof manifestSchema>
  app: AppManifest
}
const packages = new Map<string, RuntimePackage>()
const artifacts = new Map<string, RuntimePackage>()
export const packageFailures: { path: string; error: string }[] = []

function namedFunctions<H>(value: unknown, names: string[]): Map<string, H> {
  const exported = value ?? {}
  if (!exported || typeof exported !== 'object' || Array.isArray(exported)) throw new Error('Expected named package functions')
  const entries = Object.entries(exported)
  if (entries.length !== new Set(names).size || entries.some(([name, handler]) => !names.includes(name) || typeof handler !== 'function'))
    throw new Error('Package handlers and authorization callbacks must match declared names')
  return new Map(entries as [string, H][])
}

export function availableRuntimeVersions() {
  return [...artifacts.values()].map(({ name, version, digest }) => ({ name, version, digest }))
    .sort((a, b) => a.name.localeCompare(b.name) || compareVersions(a.version, b.version))
}

async function contained(root: string, name: string): Promise<string> {
  if (isAbsolute(name)) throw new Error('Package paths must be relative')
  const target = await realpath(resolve(root, name))
  const rel = relative(root, target)
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel))
    throw new Error('Package path escapes its declared root')
  return target
}

// Shipped files, never operator directory spelling, identify an artifact.
export async function artifactDigest(root: string) {
  const hash = createHash('sha256')
  async function walk(directory: string) {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (['node_modules', '.git'].includes(entry.name)) continue
      if (entry.isSymbolicLink()) refuse('Package artifact must not contain symbolic links')
      const file = resolve(directory, entry.name)
      if (entry.isDirectory()) await walk(file)
      else {
        const bytes = await readFile(file)
        hash.update(canonical([relative(root, file), bytes.toString('base64')]))
      }
    }
  }
  await walk(root)
  return hash.digest('hex')
}

async function verifyArtifact(pkg: RuntimePackage | undefined): Promise<RuntimePackage> {
  if (!pkg) refuse('Package artifact is unavailable; restore the exact version in configured application paths and restart')
  try {
    if (await artifactDigest(pkg.root) !== pkg.digest) refuse('Package artifact changed; restore immutable files and restart before previewing again')
  } catch (error) {
    if (error instanceof AppError) throw error
    refuse('Package artifact is missing; restore the exact version and restart')
  }
  return pkg
}

function selectPackage(pkg: RuntimePackage) {
  registerApp(pkg.app)
  registerAppTables(pkg.name, pkg.manifest.tables.map((t) => t.name))
  packages.set(pkg.name, pkg)
  registerAppDatasets(pkg.name, pkg.manifest.datasets)
  registerAppCopies(pkg.name, pkg.manifest.datasets)
}

/** #703: whether an installed app still is the folder on the app path; if only
 *  its files changed (same version, same manifest), a development database can
 *  follow them. A code-registered app has no folder, so it always matches. */
export async function repinToFolder(name: string, development: boolean): Promise<'same' | 'repinned' | 'different'> {
  const [row] = await sql`select * from installed_app where name = ${name} and runtime_package`
  if (!row) return 'same'
  const pkg = artifacts.get(`${name}@${String(row.package_version)}`)
  if (!pkg) return 'different'
  if (matchesInstalled(pkg, row)) return 'same'
  if (!development || !sameManifest(pkg, row)) return 'different'
  await sql`update installed_app set artifact_digest = ${pkg.digest} where name = ${name}`
  return 'repinned'
}

/** #912: why the installed package row is not the one this server holds,
 *  from the artifacts already loaded (no disk read): null when it matches. */
export function installedPackageDifference(row: Record<string, unknown>): 'files' | 'manifest' | 'version' | 'absent' | null {
  const name = String(row.name)
  const pkg = artifacts.get(`${name}@${String(row.package_version)}`)
  if (!pkg) return packages.has(name) ? 'version' : 'absent'
  if (matchesInstalled(pkg, row)) return null
  return sameManifest(pkg, row) ? 'files' : 'manifest'
}

/** #912: what an administrator reads when an installed, enabled app is not
 *  running on this server, and what to do about it. */
export function notRunningReason(row: Record<string, unknown>): string {
  return notRunningMessage(String(row.name), String(row.package_version ?? ''), installedPackageDifference(row), packages.get(String(row.name))?.version)
}
export function notRunningMessage(name: string, version: string, reason: 'files' | 'manifest' | 'version' | 'absent' | null, shipped?: string): string {
  switch (reason) {
    case 'files': return `App ${name} ${version} is installed, but its files changed on this server under the same version. On a development database run \`featherbase advanced apps install-app ${name}\` to re-pin it; otherwise give the changed app a new version and upgrade it.`
    case 'manifest': return `App ${name} ${version} is installed, but its featherbase.json changed on this server under the same version. Give the changed app a new version and upgrade it; on a development database you may instead recreate the database.`
    case 'version': return `App ${name} ${version} is installed, but this server has ${name} ${shipped}. Upgrade it in Apps, or ship ${name} ${version}.`
    case 'absent': return `App ${name} ${version} is installed, but this server does not have its files. Add its folder to FEATHERBASE_APP_PATHS and restart the server.`
    default: return `App ${name} is installed; it starts working after the server restarts.`
  }
}

/** The manifest this artifact declares is the one the instance installed. */
function sameManifest(pkg: RuntimePackage, row: Record<string, unknown>) {
  return storedDeclarationIs(row, pkg.app.runtime_manifest)
}

function storedDeclarationIs(row: Record<string, unknown>, declaration: unknown) {
  const stored = { ...(row.manifest as object), migrations: (row.manifest as { migrations?: unknown })?.migrations ?? [] }
  return canonical(stored) === canonical(declaration)
}

/** #1178 (D8): whether a staged app folder declares exactly what the
 *  installed record holds, checked before anything of it is loaded. */
export function declaresAsInstalled(row: Record<string, unknown>, manifest: unknown, pkg: { name: string; version: string }) {
  return storedDeclarationIs(row, { ...(manifest as object), packageName: pkg.name, packageVersion: pkg.version })
}

function assertKnownAccent(pkg: RuntimePackage) {
  const { accent } = pkg.manifest
  if (accent !== undefined && !(APP_ACCENTS as readonly string[]).includes(accent))
    throw new AppError('ValidationError', `App ${pkg.name} names the accent '${accent}'; Featherbase provides: ${APP_ACCENTS.join(', ')}`)
}

export async function verifySelectedRuntimePackage(name: string) {
  const pkg = await verifyArtifact(packages.get(name))
  assertKnownAccent(pkg)
  const [row] = await sql`select * from installed_app where name = ${name}`
  if (row && !matchesInstalled(pkg, row)) refuse('Restore the exact installed artifact before enabling')
  await assertOnlyScopeProvider(pkg)
}

// #559: exactly one enabled app provides people's scope. Checked when an app
// that provides it is installed, enabled, upgraded or activated.
async function assertOnlyScopeProvider(pkg: RuntimePackage) {
  if (!pkg.scopeProvider) return
  const others = await sql`select name from installed_app where name <> ${pkg.name} and enabled and manifest ? 'scopeProvider' order by name`
  if (others.length) throw new AppError('ConflictError',
    `Only one enabled app may provide people's scope; ${others.map(r => String(r.name)).join(', ')} already does`)
}

/** #1454: whether an app's files are loaded and serving now (its Tables' place scope can be read). */
export function isAppLoaded(app: string): boolean {
  return packages.has(app)
}

/** #1454: how an active app's Table is narrowed by places (scope filter → column), or null. A read-only copy maps
 *  its dataset's filters (an unscoped one is read whole); one of the app's own Tables its `scopedTables` entry. */
export function tablePlaceScope(table: string): Readonly<Record<string, string>> | null {
  // #1524: a plainly named Table is found by the app that declares it.
  const app = packages.get(table.includes('.') ? table.slice(0, table.indexOf('.')) : appDeclaring(table) ?? '')
  if (!app) return null
  const name = table.slice(table.indexOf('.') + 1)
  const copy = app.manifest.datasets?.find((d) => d.name === name && d.store !== 'json')
  if (copy) return copy.unscoped || !Object.keys(copy.filters).length ? null : copy.filters
  return app.manifest.scopedTables?.find((t) => t.table === table)?.filters ?? null
}

// #559: the instance's one scope provider: the enabled, active app whose
// installed manifest declares it, running its exact installed artifact. None,
// or more than one, is no provider at all.
export async function findScopeProvider(): Promise<ScopeProviderBinding | undefined> {
  const rows = await sql`select * from installed_app
    where runtime_package and enabled and not activation_pending and manifest ? 'scopeProvider'`
  if (rows.length !== 1) return undefined
  const pkg = packages.get(String(rows[0].name))
  return pkg && matchesInstalled(pkg, rows[0]) ? pkg.scopeProvider : undefined
}

function matchesInstalled(pkg: RuntimePackage, row: Record<string, unknown>) {
  if (row.package_version !== pkg.version) return false
  if (row.artifact_digest) return row.artifact_digest === pkg.digest
  // Legacy installs have no artifact fingerprint. Require their recorded
  // declaration, not just version, before trusting the operator's v1 artifact.
  return sameManifest(pkg, row)
}

// An app's directory: its npm identity and its parsed manifest.
export async function readPackageDeclaration(directory: string) {
  const root = await realpath(directory)
  const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'))
  if (typeof pkg.name !== 'string' || typeof pkg.version !== 'string')
    throw new Error('Expected npm package name and version')
  packageVersion.parse(pkg.version)
  const manifestPath = await contained(root, pkg.featherbase ?? 'featherbase.json')
  const manifest = manifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')))
  if (!SUPPORTED_PLATFORM_VERSIONS.includes(manifest.platformVersion))
    throw new Error(`App ${manifest.name} was built for platform version ${manifest.platformVersion}; this Featherbase supports ${SUPPORTED_PLATFORM_VERSIONS.join(', ')}`)
  if ((RESERVED_APP_ROOTS as readonly string[]).includes(manifest.name))
    throw new Error(`App name ${manifest.name} is reserved for Featherbase`)
  validateMigrations(manifest.name, pkg.version, manifest.tables, manifest.migrations)
  validateRoleDefaults(manifest.roleDefaults, manifest.roles)
  validateGlossary(manifest.glossary, manifest.tables, manifest.permissions)
  const names = new Set(manifest.tables.map((t) => t.name))
  if (names.size !== manifest.tables.length || !names.has(manifest.entryTable))
    throw new Error('Duplicate Tables or unknown entryTable')
  // #1524: a Table is the app's by its prefix, or by a plain name as it
  // stands on an instance ("Site"), which installing takes over if present.
  for (const table of manifest.tables) {
    if ((table.name.includes('.') && !table.name.startsWith(`${manifest.name}.`)) || !table.label || table.system || table.data_source)
      throw new Error('Package Tables require the app\'s own prefix or a plain name, a label and local storage')
  }
  return { root, pkg: pkg as { name: string; version: string }, manifest }
}

export function runtimePackageDeclarations() {
  return [...packages.values()].map(({ manifest, version }) => ({ manifest, version }))
}

export async function installedPackageDeclarations() {
  const rows = await sql`select manifest, package_version from installed_app where runtime_package`
  return rows.flatMap(row => {
    const { packageName: _name, packageVersion: _version, ...declaration } = row.manifest ?? {}
    const parsed = manifestSchema.safeParse(declaration)
    return parsed.success ? [{ manifest: parsed.data, version: String(row.package_version ?? _version) }] : []
  })
}

/** What an app's declaration must satisfy beyond its shape, checked from the
 *  manifest alone as its files are loaded: no file read, no code run. */
export function checkDeclaration(manifest: z.infer<typeof manifestSchema>) {
  const names = new Set(manifest.tables.map(t => t.name))
  const provider = manifest.scopeProvider
  // #1453: the app that says who has a place cannot also take a role from having one (it would keep itself in)
  if (manifest.orgChartRoles?.length && provider) throw new Error("The app that provides people's scope cannot declare orgChartRoles")
  if (provider) {
    if (!manifest.server) throw new Error('A scope provider requires a server module')
    // An owned Table the provider reads must carry the mark; another
    // Table's mark is checked on every read.
    const notDeclared = provider.unmarkedTables?.find(table => !provider.tables.includes(table))
    if (notDeclared) throw new Error(`A scope provider's unmarked Table ${notDeclared} is not one of the Tables it reads`)
    const notListed = provider.optionalTables?.find(table => !provider.tables.includes(table))
    if (notListed) throw new Error(`A scope provider's optional Table ${notListed} is not one of the Tables it reads`)
    // An app's own Table is installed with the app, so it is never optional.
    const ownOptional = provider.optionalTables?.find(table => manifest.tables.some(t => t.name === table))
    if (ownOptional) throw new Error(`A scope provider's own Table ${ownOptional} is installed with the app; it cannot be optional`)
    for (const [table, columns] of Object.entries(provider.optionalColumns ?? {})) {
      if (!provider.tables.includes(table)) throw new Error(`A scope provider's optional columns of ${table} are not on one of the Tables it reads`)
      const undeclared = columns.find(column => !manifest.baseTables?.read?.[table]?.includes(column))
      if (undeclared) throw new Error(`A scope provider's optional column ${table}.${undeclared} is not one the app declares reading`)
    }
    const ownUnmarked = provider.unmarkedTables?.find(table => manifest.tables.some(t => t.name === table))
    if (ownUnmarked) throw new Error(`A scope provider's own Table ${ownUnmarked} must be marked decides_scope`)
    for (const table of provider.tables) {
      const owned = manifest.tables.find(t => t.name === table)
      if (owned && !owned.decides_scope) throw new Error('A scope provider reads only Tables marked decides_scope')
      if (owned?.columns.some(column => column.column_type === 'Sub-table')) throw new Error('A scope provider cannot read Tables with Sub-tables')
    }
  }
  const actionOperations = manifest.actions?.version === 2 ? manifest.actions.operations : {}
  const readOperations = manifest.reads?.operations ?? {}
  const allOperations = [...Object.values(actionOperations), ...Object.values(readOperations)]
  const barKeys = new Set<string>()
  for (const control of manifest.bar ?? []) {
    if (!Object.hasOwn(readOperations, control.options))
      throw new Error(`The bar's ${control.picker} picker is filled from ${control.options}, which is not one of the app's reads`)
    if (barKeys.has(control.sets)) throw new Error(`Two bar controls set ${control.sets}; each sets its own key`)
    barKeys.add(control.sets)
  }
  // #1237: an app opens only its own rows, on its own pages.
  for (const [table, address] of Object.entries(manifest.recordPages ?? {})) {
    if (!manifest.tables.some((declared) => declared.name === table))
      throw new Error(`The app's record page for ${table} is for a Table that is not one of the app's`)
    if (!address.startsWith(appHref(manifest.name)))
      throw new Error(`The app's record page for ${table} is ${address}, which is not one of the app's own pages (${appHref(manifest.name)}…)`)
  }
  // #1282 G1–G6: each level of an area hangs from the one above it, and the first from none.
  for (const area of manifest.areas ?? []) {
    const [first, ...below] = area.levels
    if (first!.parent) throw new Error(`The app's area ${area.name} starts at ${first!.table}, which has no level above it to link to`)
    below.forEach((level, i) => {
      if (!level.parent) throw new Error(`The app's area ${area.name} names ${level.table} under ${area.levels[i]!.table} without the link to it`)
    })
  }
  // #1282 C10–C11: worked-out sections only read, so their read must be one of the app's reads.
  const sections = manifest.people?.sections
  if (sections && !Object.hasOwn(readOperations, sections))
    throw new Error(`The app's people sections come from ${sections}, which is not one of the app's reads`)
  // #1282: a Why only reads: both its names must be the app's reads, never its actions.
  for (const [table, why] of Object.entries(manifest.why ?? {})) {
    if (!Object.hasOwn(readOperations, why.explain))
      throw new Error(`The app's Why for ${table} is explained by ${why.explain}, which is not one of the app's reads`)
    if (!Object.hasOwn(readOperations, why.may))
      throw new Error(`The app's Why for ${table} is offered by ${why.may}, which is not one of the app's reads`)
    if (why.label !== undefined && !WHY_LABEL.test(why.label))
      throw new Error(`The app's Why label for ${table} must read "Why: …" in Title Case, like "${WHY_DEFAULT_LABEL}"`)
  }
  // #1340: facts only read: a describer and each preview are the app's reads; what a preview previews is its action;
  // the Table described is the app's own.
  for (const [table, records] of Object.entries(manifest.records ?? {})) {
    if (!manifest.tables.some(t => t.name === table))
      throw new Error(`The app describes ${table}, which is not one of its Tables`)
    if (records.describe && !Object.hasOwn(readOperations, records.describe))
      throw new Error(`The app's ${table} rows are described by ${records.describe}, which is not one of the app's reads`)
    for (const [action, preview] of Object.entries(records.previews ?? {})) {
      if (!Object.hasOwn(actionOperations, action))
        throw new Error(`The app previews ${action}, which is not one of the app's actions`)
      if (!Object.hasOwn(readOperations, preview))
        throw new Error(`The app's preview of ${action} is ${preview}, which is not one of the app's reads`)
    }
  }
  if (manifest.access?.gate && !Object.hasOwn(readOperations, manifest.access.gate))
    throw new Error(`The app's gate is its read ${manifest.access.gate}, which is not one of the app's reads`)
  const strangers = (manifest.access?.approvers ?? []).filter(role => !(manifest.roles ?? []).includes(role))
  if (strangers.length) throw new Error(`The app's access approvers must be its own roles: ${strangers.join(', ')}`)
  const opener = manifest.access?.grant?.opener
  if (opener && !(manifest.roles ?? []).includes(opener)) throw new Error(`The app's access opener must be one of its own roles: ${opener}`)
  const sidebarStrangers = (manifest.sidebar?.sections ?? []).flatMap(section => section.items.flatMap(item => item.roles ?? []))
    .filter(role => !(manifest.roles ?? []).includes(role))
  if (sidebarStrangers.length) throw new Error(`A sidebar row may be for the app's own roles only: ${[...new Set(sidebarStrangers)].join(', ')}`)
  if (manifest.viewAs && !(manifest.roles ?? []).includes(manifest.viewAs.role))
    throw new Error(`The app's View as role must be one of its own roles: ${manifest.viewAs.role}`)
  if (manifest.viewAs?.actRole && (manifest.viewAs.actRole === manifest.viewAs.role || !(manifest.roles ?? []).includes(manifest.viewAs.actRole)))
    throw new Error(`The app's Act as role must be another of its own roles: ${manifest.viewAs.actRole}`)
  const unknownActing = (manifest.actAsActions ?? []).filter(action => !Object.hasOwn(actionOperations, action))
  if (unknownActing.length) throw new Error(`An action open to acting must be one of the app's actions: ${unknownActing.join(', ')}`)
  if (manifest.people?.describe && !Object.hasOwn(readOperations, manifest.people.describe))
    throw new Error(`The app's people are described by its read ${manifest.people.describe}, which is not one of the app's reads`)
  if (manifest.viewAs && !Object.hasOwn(readOperations, manifest.viewAs.people))
    throw new Error(`The app's View as people are found by its read ${manifest.viewAs.people}, which is not one of the app's reads`)
  // #666: an operation needs only secrets the app declares.
  const declaredSecrets = new Set(secretEntries(manifest.secrets).map(entry => entry.name))
  for (const [kind, operations] of [['read', readOperations], ['action', actionOperations]] as const)
    for (const [operation, declaration] of Object.entries(operations))
      for (const secret of declaration.needs ?? [])
        if (!declaredSecrets.has(secret)) throw new Error(`The ${kind} ${operation} needs the secret ${secret}, which the app does not declare in its secrets`)
  for (const operation of allOperations) validateOperationFacts(operation, manifest.tables)
  validateAppJobs(manifest.name, manifest, declaredSecrets)
  validateAppCopies(manifest.name, manifest)
  validateScopedTables(manifest.name, manifest.tables, manifest.scopedTables)
  for (const role of manifest.orgChartRoles ?? [])
    if (!(manifest.roles ?? []).includes(role) || PLATFORM_ROLES.includes(role))
      throw new Error(`orgChartRoles names ${role}, which is not one of the app's own roles`)
  for (const declaration of [manifest.actions, manifest.reads]) {
    if (!declaration) continue
    if (!manifest.server) throw new Error('Declared operations require a server module')
    for (const table of declaration.tables) {
      if (!names.has(table) && (!manifest.permissions.some(permission => permission.table === table) || table.includes('.')))
        throw new Error('Shared action Tables require declared permissions; other apps are not allowed')
    }
  }
}

// One app directory, validated and loaded: its manifest, fingerprint and
// server module. Registers nothing.
async function loadArtifact(directory: string): Promise<RuntimePackage> {
  const { root, pkg, manifest } = await readPackageDeclaration(directory)
  const digest = await artifactDigest(root)
  const names = new Set(manifest.tables.map(t => t.name))
  let clientRoot: string | undefined
  if (manifest.client) {
    clientRoot = await contained(root, manifest.client)
    if (!(await stat(clientRoot)).isDirectory()) throw new Error('Client root is not a directory')
    await contained(clientRoot, 'index.html')
  }
  const doc_events: AppManifest['doc_events'] = {}
  let handlers = new Map<string, RuntimeActionHandler>()
  let readHandlers = new Map<string, RuntimeReadHandler>()
  let resolvers = new Map<string, AppScopeResolver>()
  let authorizers = new Map<string, AppProductAuthorizer>()
  let providers = new Map<string, AppScopeProvider>()
  let jobHandlers = new Map<string, RuntimeJobHandler>()
  const provider = manifest.scopeProvider
  checkDeclaration(manifest)
  const actionOperations = manifest.actions?.version === 2 ? manifest.actions.operations : {}
  const readOperations = manifest.reads?.operations ?? {}
  const allOperations = [...Object.values(actionOperations), ...Object.values(readOperations)]
  if (manifest.server) {
    const modulePath = await contained(root, manifest.server)
    if (!/\.(mjs|js)$/.test(modulePath)) throw new Error('Server module must be compiled JavaScript')
    const module = await import(/* @vite-ignore */ `${pathToFileURL(modulePath).href}?artifact=${digest}`)
    if (module.platformVersion !== manifest.platformVersion)
      throw new Error(`App ${manifest.name}'s server module was built for platform version ${String(module.platformVersion)}, but its manifest says ${manifest.platformVersion}`)
    handlers = namedFunctions(module.actions, manifest.actions?.version === 1 ? manifest.actions.names : Object.keys(actionOperations))
    readHandlers = namedFunctions(module.reads, Object.keys(readOperations))
    resolvers = namedFunctions(module.scopeResolvers, allOperations.flatMap(o => 'scope' in o && o.scope.kind === 'resolver' ? [o.scope.name] : []))
    authorizers = namedFunctions(module.authorizers, allOperations.flatMap(o => o.authorization.kind === 'product' ? [o.authorization.name] : []))
    providers = namedFunctions(module.scopeProviders, provider ? [provider.name] : [])
    jobHandlers = namedFunctions(module.jobs, (manifest.jobs ?? []).map(job => job.name))
    for (const [table, validator] of Object.entries(module.validators ?? {})) {
      if (!names.has(table) || typeof validator !== 'function')
        throw new Error('Validators must target owned Tables')
      doc_events[table] = { before_validate: (ctx) => usingTransaction(ctx.tx, async () => {
        // #1418: a validator reads the app's read-only copies too (the current load), never writes them.
        const access = callerDocuments(manifest.name, [...names], ctx.user, appCopyTables(manifest.name))
        // #1428: the same base Table reads as the app's reads and actions, declared columns only.
        const base = baseTablesReader(manifest.name, manifest.baseTables, linkedTables((await loadAppSetup(manifest.name, manifest)).settings))
        try {
          await (validator as Validator)({
            baseTables: base.helper,
            row: ctx.row, old: ctx.old, user: ctx.user, roles: await callerRoles(ctx.user), isNew: ctx.isNew, ...(ctx.undo ? { undo: { session: ctx.undo.session } } : {}),
            now: new Date().toISOString(), timeZone: (await getSystemSettings()).time_zone,
            documents: Object.freeze({ get: access.documents.get, list: access.documents.list, members: access.documents.members }),
            reject(message, fields) {
              // #1468: the refusal is traced in the Request Log (who, the Table, the row, this message), not in a log line.
              throw new AppError('ValidationError', message, fields)
            },
          })
        } finally { await access.close(); await base.close() }
      }) }
    }
    // Destructive operations do not run save validation. Opt in separately
    // without changing existing validators or pre-row lock acquisition.
    for (const [table, guard] of Object.entries(module.destructiveGuards ?? {})) {
      if (!names.has(table) || typeof guard !== 'function')
        throw new Error('Destructive guards must target owned Tables')
      for (const event of ['on_trash', 'before_rename'] as const) {
        (doc_events[table] ??= {})[event] = (ctx) => (guard as DestructiveGuard)({
          row: ctx.row, user: ctx.user, isNew: false,
          reject(message, fields) { throw new AppError('ValidationError', message, fields) },
        })
      }
    }
  }
  const bindOperations = (operations: Record<string, AppOperationDeclaration>) => new Map(Object.entries(operations).map(([name, declaration]): [string, DeclaredAppOperation] =>
    [name, { declaration: freezeJson(declaration), resolver: 'scope' in declaration && declaration.scope.kind === 'resolver' ? resolvers.get(declaration.scope.name) : undefined,
      authorizer: declaration.authorization.kind === 'product' ? authorizers.get(declaration.authorization.name) : undefined,
      ...(declaration.policy.kind === 'person_scope' ? { scopeProvider: findScopeProvider } : {}) }]))
  const setup = () => loadAppSetup(manifest.name, manifest)
  // #1505: the engine creates the Tables; their declared rows are written after (app-reference-rows.ts).
  const app: AppManifest = { name: manifest.name, tables: manifest.tables.map(({ rows: _rows, seeded_columns: _seeded, ...table }) => table),
    roles: manifest.roles, permissions: manifest.permissions, doc_events, runtime_package: true,
    scheduler_events: bindAppJobs({ app: manifest.name, jobs: manifest.jobs ?? [], handlers: jobHandlers, setup, datasets: manifest.datasets ?? [], baseTables: manifest.baseTables }),
    runtime_identity: { version: pkg.version, digest, ledger: migrationLedger(manifest.migrations) },
    runtime_manifest: { ...manifest, packageName: pkg.name, packageVersion: pkg.version } }
  return { name: manifest.name, title: manifest.title,
    entryTable: manifest.entryTable, clientRoot, root, version: pkg.version, digest, manifest, app,
    scopeProvider: provider ? { app: manifest.name, title: manifest.title, version: pkg.version, tables: provider.tables, unmarkedTables: provider.unmarkedTables ?? [], optionalTables: provider.optionalTables ?? [], optionalColumns: provider.optionalColumns ?? {}, identifiers: provider.identifiers ?? [], provide: providers.get(provider.name)! } : undefined,
    // V1 stays recognizable as an exact upgrade predecessor, never gets a default policy.
    actions: manifest.actions ? { entryTable: manifest.entryTable, tables: manifest.actions.tables, handlers, operations: bindOperations(actionOperations), setup, baseTables: manifest.baseTables } : undefined,
    reads: manifest.reads ? { entryTable: manifest.entryTable, tables: manifest.reads.tables, handlers: readHandlers, operations: bindOperations(readOperations), setup, datasets: manifest.datasets, baseTables: manifest.baseTables } : undefined }
}

// The apps on `paths`, by name@version, as boot takes them: each loaded and
// validated, and a version shipped twice with different files dropped as a
// conflict (Codex round 1 on #643: the release guard must agree with boot).
// Registers nothing.
async function loadArtifacts(paths: string[]) {
  const loaded = new Map<string, RuntimePackage>()
  const failures: { path: string; error: string }[] = []
  const duplicates = new Set<string>()
  // `<folder>/*` is every folder in it: an image can set this variable once
  // though the apps it holds depend on the instance it was built for (#703).
  const directories: string[] = []
  for (const path of paths) {
    if (!path.endsWith('/*')) { directories.push(path); continue }
    const folder = path.slice(0, -2)
    try {
      const entries = await readdir(folder, { withFileTypes: true })
      // A dot-folder is never an app: delivery (#1178) stages its work in them.
      directories.push(...entries.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => resolve(folder, e.name)).sort())
    } catch (error) {
      failures.push({ path, error: errorMessage(error) })
    }
  }
  for (const directory of directories) {
    try {
      const pkg = await loadArtifact(directory)
      const key = `${pkg.name}@${pkg.version}`
      if (duplicates.has(key)) refuse('Duplicate different artifacts for one package version')
      const duplicate = loaded.get(key)
      if (duplicate) {
        if (duplicate.digest === pkg.digest) continue
        // #1178 (D8): a delivered copy beside the image's copy of the same
        // version wins while the image's copy is still the one it replaced; a
        // deploy that brings other files wins over it. Delivered paths come last.
        const { deliveredOver } = await import('./app-delivery')
        const [over, duplicateOver] = [await deliveredOver(pkg.root), await deliveredOver(duplicate.root)]
        if ((over === null) !== (duplicateOver === null)) {
          const [delivered, image] = over !== null ? [pkg, duplicate] : [duplicate, pkg]
          loaded.set(key, (over ?? duplicateOver) === image.digest ? delivered : image)
          continue
        }
        loaded.delete(key)
        duplicates.add(key)
        refuse('Duplicate different artifacts for one package version')
      }
      loaded.set(key, pkg)
    } catch (error) {
      failures.push({ path: directory, error: errorMessage(error) })
    }
  }
  return { loaded, failures }
}

/** #642 (E7): the installed rows (`name`, `package_version`,
 *  `artifact_digest`, `manifest`) whose exact version and fingerprint no app on
 *  `paths` ships, as boot would take them. */
/** #1178 (D8): the digest of `name@version` on `paths`, or '' when none ships. */
export async function shippedDigest(paths: string[], name: string, version: string): Promise<string> {
  return (await loadArtifacts(paths)).loaded.get(`${name}@${version}`)?.digest ?? ''
}

export async function unshippedApps<Row extends Record<string, unknown>>(installed: Row[], paths: string[]): Promise<Row[]> {
  const shipped = [...(await loadArtifacts(paths)).loaded.values()]
  return installed.filter(row => !shipped.some(pkg => pkg.name === row.name && matchesInstalled(pkg, row)))
}

/** #703: why an installed row is not on `paths`: its files changed under the
 *  same version and manifest, its manifest changed under the same version, or
 *  that version is not there at all. */
export async function whyUnshipped(row: Record<string, unknown>, paths: string[]): Promise<'files' | 'manifest' | 'upgraded' | 'absent'> {
  const shipped = [...(await loadArtifacts(paths)).loaded.values()]
  const pkg = shipped.find(p => p.name === row.name && p.version === row.package_version)
  // #1178 (D4): a newer version replaces it; the deploy upgrades from the installed record.
  if (!pkg) return shipped.some(p => p.name === row.name && compareVersions(p.version, String(row.package_version)) > 0) ? 'upgraded' : 'absent'
  return sameManifest(pkg, row) ? 'files' : 'manifest'
}

// Boot discovery indexes versions without upgrading an installed application.
// Importing any server module grants full Node privileges, deliberately.
export function discoverPackages(paths: string[]) {
  return appOperation(async () => {
    forgetRuntimePackages()
    forgetAppDatasets()
    forgetAppCopies()
    packages.clear()
    artifacts.clear()
    packageFailures.length = 0
    const { loaded, failures } = await loadArtifacts(paths)
    for (const [key, pkg] of loaded) artifacts.set(key, pkg)
    for (const failure of failures) {
      packageFailures.push(failure)
      console.warn('[runtime-packages] Artifact rejected:', failure.path, failure.error)
    }
    const installed = await sql`select * from installed_app where runtime_package`
    for (const pkg of artifacts.values()) {
      const row = installed.find(r => r.name === pkg.name)
      if (row ? matchesInstalled(pkg, row) : !packages.has(pkg.name) || compareVersions(pkg.version, packages.get(pkg.name)!.version) > 0)
        selectPackage(pkg)
    }
    return packageFailures
  }, true)
}

/** Add only the explicitly chosen package. Boot discovery clears the registry;
 *  using it during preparation would unwire every already-running app. Its one
 *  caller has just checked, in the same operation, that the declaration is the
 *  reviewed one, so the package is `name`. */
export function registerPreparedPackage(directory: string, name: string) {
  return appOperation(async () => {
    if ((await listInstalledApps()).some(app => app.name === name))
      throw new AppError('ConflictError', `App ${name} is already installed; use the upgrade lifecycle`)
    const pkg = await loadArtifact(directory)
    artifacts.set(`${pkg.name}@${pkg.version}`, pkg)
    selectPackage(pkg)
  }, true)
}

export function runPackageAction(app: string, action: string, input: unknown, user: string) {
  // #1469: while acting as someone, only an action the app names as safe runs; it could otherwise
  // give roles or access of the app's own in the person's name.
  if (actingAs() && !packages.get(app)?.manifest.actAsActions?.includes(action))
    throw new AppError('PermissionError', NOT_WHILE_ACTING)
  return executeRuntimeAction(app, action, input, user, () => packages.get(app)?.actions)
}

export function runPackageRead(app: string, read: string, input: unknown, user: string, discovery = false) {
  return executeRuntimeRead(app, read, input, user, () => packages.get(app)?.reads, discovery)
}

/** POST /api/app_reads/:app/:read, called by people and pages. A read the app declares for its worked-out sections
 *  (#1282, Codex adversarial round 2) answers only through GET /api/worked-out, which checks the record and scrubs the
 *  answer for the viewer; called here it would skip both. */
export function runPublicPackageRead(app: string, read: string, input: unknown, user: string, discovery = false) {
  if (packages.get(app)?.manifest.people?.sections === read)
    throw new AppError('PermissionError', "This read answers only through the record panel's worked-out sections")
  // #1340: a record describer or preview answers only through /api/records, which checks and scrubs it.
  if (isRecordsRead(app, read)) throw new AppError('PermissionError', "This read answers only through Featherbase's record pages")
  return runPackageRead(app, read, input, user, discovery)
}

export function declaredPackageActions() {
  return [...packages.values()].map(pkg => ({ app: pkg.name, actions: [...(pkg.actions?.handlers.keys() ?? [])],
    ...(pkg.manifest.actions?.version === 1 ? { diagnostic: 'Explicit action policy upgrade required' } : {}) }))
}

/** #1178 (D4): what an upgrade moves from is the installed record, written
 *  when that version was installed or upgraded to: its declaration, package
 *  name and fingerprint. The server needs only the new version's files. */
function installedRecord(row: Record<string, unknown>) {
  const declared = row.manifest as (z.infer<typeof manifestSchema> & { packageName?: string; packageVersion?: string }) | null
  if (typeof declared?.packageName !== 'string')
    refuse('The installed version has no complete record to upgrade from; reinstall it on a development database')
  // The stored declaration is the parsed manifest, so its defaults (permissions: []) are filled in.
  return { version: String(row.package_version), digest: String(row.artifact_digest),
    manifest: declared, app: { runtime_manifest: declared as unknown } }
}

/** #1169: a grant an upgrade may make on its own: to a role the version declares (never All, Guest or a platform role)
 *  on one of the app's own Tables, never a platform Table (such as Comment) or another app's. Any other grant is made
 *  by hand on each instance; an upgrade declaring one is refused. */
export const upgradeMayGrant = (name: string, manifest: { roles?: string[]; tables?: readonly { name: string }[] }, permission: { role: string; table: string }) =>
  (manifest.roles ?? []).includes(permission.role) && !PLATFORM_ROLES.includes(permission.role)
    // #1524: one the app declares, prefixed or plain.
    && (permission.table.startsWith(`${name}.`) || (manifest.tables ?? []).some((t) => t.name === permission.table))

/** An app's featherbase.json, parsed as an instance reads it (no files checked, no platform version required). */
export const parseManifest = (value: unknown) => manifestSchema.parse(value)

/** One side of an upgrade, as its declaration alone says it: the version, the parsed manifest and the npm name. */
export interface DeclaredVersion { version: string; manifest: z.infer<typeof manifestSchema>; packageName: string }

/** #1465: what an upgrade checks on the two declarations alone, with no database: the version moves forward, the
 *  installed migration ledger is the start of the target's, the pending steps replay the installed Tables into the
 *  target's, no dataset is widened, and every grant is one an upgrade may apply. Refuses as the upgrade would; CI runs
 *  it from each Jeyarama app's released version to the branch's (runtime-upgrade-chain.test.ts). */
export function checkUpgradeDeclarations(name: string, prior: DeclaredVersion, target: DeclaredVersion, installedLedger: { id: string; checksum: string }[]) {
  if (compareVersions(target.version, prior.version) <= 0) refuse('Target must be newer than installed version; downgrades are unsupported')
  const history = target.manifest.migrations
  const ledger = migrationLedger(history)
  if (canonical(installedLedger) !== canonical(ledger.slice(0, installedLedger.length)))
    refuse('Migration checksum history changed or was omitted')
  const pending = history.slice(installedLedger.length)
  if (!pending.length || pending[0].fromVersion !== prior.version)
    refuse('Migration history skips the installed version')
  // #651: the installed declaration with the pending history replayed must be
  // exactly the target's declaration; anything else is an undeclared change.
  const operations = pending.flatMap(m => m.operations)
  if (!sameDeclaration(replayForward(name, prior.manifest.tables, operations), target.manifest.tables))
    refuse('Unsupported destructive or undeclared schema change')
  // #437: an upgrade may withdraw grants (narrowing access is always safe to
  // apply); since #1169 it may also add or widen them for its own roles (see
  // ownRole below). #651: a renamed Table's grants follow it,
  // a dropped Table's grants end with it (a Table later given its name does
  // not inherit them), and a Table the upgrade adds arrives with exactly the
  // grants this version declares for it, listed in the preview.
  // #1169: a dataset that was scoped staying scoped; becoming unscoped would give every reader
  // every row with nothing in the preview. A new dataset may start unscoped.
  const widened = (target.manifest.datasets ?? []).filter(d => d.unscoped && (prior.manifest.datasets ?? []).some(p => p.name === d.name && !p.unscoped))
  if (widened.length) refuse(`The dataset ${widened.map(d => d.name).join(', ')} was limited to each reader's stores; an upgrade can't make it unscoped. Declare a new dataset instead`)
  const { added, follow } = tableFates(prior.manifest.tables.map(t => t.name), operations)
  const priorGrants = prior.manifest.permissions.map(p => ({ prior: p, now: follow(p.table) === undefined ? null : { ...p, table: follow(p.table)! } }))
  const held = new Set(priorGrants.flatMap(g => g.now ? [canonical(g.now)] : []))
  // Replacing an All grant with the identical app-member grant narrows its
  // audience. No flag, tier, or row-scope expansion is admitted here.
  const narrowsAudience = (permission: typeof target.manifest.permissions[number]) => {
    if (!target.manifest.roles?.includes(permission.role) || ['All', 'Guest'].includes(permission.role)) return false
    const { role: _role, ...scope } = permission
    return priorGrants.some(({ now }) => {
      if (!now || now.role !== 'All') return false
      const { role: _priorRole, ...priorScope } = now
      return canonical(scope) === canonical(priorScope)
    })
  }
  // #1169 (owner, 14-Nov-2026): an upgrade applies the access its version
  // declares, new or wider, so a fix reaches production without the owner
  // present. Only to a role the version itself declares (never All or Guest,
  // never a platform role, never another app's or the instance's own), and
  // only on the app's own Tables, never a platform or another app's Table. Each
  // grant is in the preview, and the activity log names it once applied.
  const ownRole = (permission: typeof target.manifest.permissions[number]) => upgradeMayGrant(name, target.manifest, permission)
  if (!target.manifest.permissions.every((p) => added.has(p.table) || held.has(canonical(p)) || narrowsAudience(p) || ownRole(p)) || prior.packageName !== target.packageName)
    refuse('Permission or package identity changes are unsupported')
  return { ledger, pending, operations, added, priorGrants, held, narrowsAudience, ownRole }
}

async function upgradePlan(name: string, version: string, preview = true) {
  const [row] = await sql`select * from installed_app where name = ${name} and runtime_package`
  if (!row) refuse('Upgrade requires an installed runtime application')
  const target = await verifyArtifact(artifacts.get(`${name}@${version}`))
  assertKnownAccent(target)
  const prior = installedRecord(row)
  if (row.activation_pending) throw new AppError('ConflictError', 'Activate the committed upgrade before previewing another version')
  const declared = (pkg: { version: string; manifest: z.infer<typeof manifestSchema>; app: { runtime_manifest?: unknown } }): DeclaredVersion =>
    ({ version: pkg.version, manifest: pkg.manifest, packageName: (pkg.app.runtime_manifest as { packageName: string }).packageName })
  const { ledger, pending, operations, added, priorGrants, held, narrowsAudience, ownRole } =
    checkUpgradeDeclarations(name, declared(prior), declared(target), row.migration_ledger as { id: string; checksum: string }[])
  // #1192: a role this version declares and the installed one did not is
  // created by the upgrade, with its declared grants (#1169: writes too, on
  // any of the app's Tables). Only a role the instance does not have yet: it
  // starts with no holders. A
  // same-named role already there is refused rather than merged, and checked
  // again when the upgrade is applied. A platform role is never new.
  const priorRoles = new Set(prior.manifest.roles ?? [])
  const newRoles = (target.manifest.roles ?? []).filter(role => !priorRoles.has(role) && !PLATFORM_ROLES.includes(role))
  const taken = newRoles.length ? await sql`select row_id from role where row_id in ${sql(newRoles)} order by row_id` : []
  if (taken.length)
    refuse(`The role ${taken.map(row => String(row.row_id)).join(', ')} already exists on this instance; this version declares it as new. Rename or remove that role, then upgrade`)
  const kept = new Set(target.manifest.permissions.map(canonical))
  const withdrawn = priorGrants.filter(g => !g.now || !kept.has(canonical(g.now))).map(g => g.prior)
  const granted = target.manifest.permissions.filter(p => added.has(p.table) || (!held.has(canonical(p)) && (narrowsAudience(p) || ownRole(p))))
  const destructive = operations.some(op => 'destructive' in op && op.destructive === true)
  // #700: what the upgrade does to the app's scheduled jobs.
  const jobs = planJobChanges(name, prior.manifest.jobs ?? [], target.manifest.jobs ?? [])
  const plan = { name, currentVersion: prior.version, targetVersion: target.version,
    currentArtifact: prior.digest, targetArtifact: target.digest, enabled: row.enabled,
    migrations: pending.map(m => ({ id: m.id, checksum: checksum(m), operations: m.operations })),
    tables: [...new Set(operations.flatMap(op => op.kind === 'renameTable' ? [op.from, op.to] : [typeof op.table === 'string' ? op.table : op.table.name]))],
    roles: newRoles.map(role => ({ create: role })),
    // #1453: roles the org chart may give: listed so an upgrade never adds one unseen (each still needs its rule)
    orgChartRoles: {
      added: (target.manifest.orgChartRoles ?? []).filter(role => !(prior.manifest.orgChartRoles ?? []).includes(role)),
      removed: (prior.manifest.orgChartRoles ?? []).filter(role => !(target.manifest.orgChartRoles ?? []).includes(role)),
    },
    permissions: [...withdrawn.map((p) => ({ withdraw: p })), ...granted.map((p) => ({ grant: p }))], jobs, indexes: [], destructive,
    // #1505: the declared rows the steps add, change or retire.
    rows: operations.flatMap((op): { add?: string; change?: string; columns?: string[]; retire?: string }[] => op.kind === 'addRow' ? [{ add: `${op.table} ${op.row.row_id}` }]
      : op.kind === 'alterRow' ? [{ change: `${op.table} ${op.row_id}`, columns: Object.keys(op.to) }]
      : op.kind === 'retireRow' ? [{ retire: `${op.table} ${op.row.row_id}` }] : []),
    dataEffects: destructive ? 'Destructive: the steps under losses remove data; every other row is unchanged' : 'Existing rows unchanged; added columns are NULL unless backfilled',
    codeOnly: operations.length === 0 }
  // What this instance would lose: the steps run in a rolled-back
  // transaction, so a step the upgrade would refuse here (an unmarked
  // narrowing that rows still use, a required column left empty) is refused
  // now. Kept outside the plan's identity: rows written between preview and
  // apply must not make the review stale. Applying runs the steps for real
  // in its own transaction, so it does not count them first.
  // #1524: and the instance's Tables its steps would take over, with their
  // differences, outside the plan's identity for the same reason.
  const adoption: Adoption[] = []
  const losses = preview ? await countLosses(name, pending, { ownsClient: typeof target.manifest.client === 'string',
    rows: { version: target.version, target: target.manifest.tables, prior: prior.manifest.tables }, adopted: adoption }) : []
  return { row, target, prior, pending, ledger, withdrawn, granted, newRoles, jobs,
    plan: { ...plan, planId: checksum(plan), losses: losses.map(describeLoss), adoption } }
}

// #651: where an upgrade's operations take the app's Tables, by identity,
// not by name: each installed Table ends under its final name, or is dropped
// (undefined); the names that end up holding a Table this upgrade added.
// A Table that is not the app's own keeps its name.
function tableFates(installed: string[], operations: Operation[]) {
  // Name held now -> the installed Table it is, or null when this upgrade added it.
  const holds = new Map<string, string | null>(installed.map(name => [name, name]))
  for (const op of operations) {
    if (op.kind === 'addTable') holds.set(op.table.name, null)
    if (op.kind === 'dropTable') holds.delete(op.table.name)
    if (op.kind === 'renameTable') {
      holds.set(op.to, holds.get(op.from) ?? null)
      holds.delete(op.from)
    }
  }
  const finalName = new Map([...holds].flatMap(([name, origin]) => origin === null ? [] : [[origin, name] as const]))
  return { added: new Set([...holds].flatMap(([name, origin]) => origin === null ? [name] : [])),
    follow: (table: string) => installed.includes(table) ? finalName.get(table) : table }
}

// Exclusive: the preview runs the steps (and their DDL) to count what they remove.
export function previewAppUpgrade(name: string, version: string) {
  return appOperation(async () => (await upgradePlan(name, version)).plan, true)
}

export function upgradeApp(name: string, version: string, planId: string, actor = 'Administrator') {
  return appOperation(async () => {
    const [done] = await sql`select * from installed_app where name = ${name}`
    if (done?.package_version === version && done.upgrade_plan === planId) {
      const target = await verifyArtifact(artifacts.get(`${name}@${version}`))
      if (!matchesInstalled(target, done)) refuse('Restore the exact committed artifact before retrying')
      return { name, version, activationPending: done.activation_pending }
    }
    const prepared = await upgradePlan(name, version, false)
    if (prepared.plan.planId !== planId) throw new AppError('ConflictError', 'Upgrade plan is stale; preview and review again')
    if (prepared.row.enabled) await assertOnlyScopeProvider(prepared.target)
    try {
      // Provisioning: the app's Tables answer the engine while it rebuilds
      // them, enabled or not. Everything below is one transaction.
      // #1505: what its saves set off (email rules, webhooks, after-commit hooks) waits for the commit.
      await afterCommitOf(() => withTransaction(() => provisionApp(name, async () => {
        // Only the grants this app owns: an adopted, pre-existing grant stays.
        // Withdrawn first, under the names the Tables have before any rename.
        for (const p of prepared.withdrawn) {
          // The app's grant and its own line-item grants under it.
          const closure = (await sql`
            with recursive withdrawn as (
              select row_id from permission
              where owner_app = ${name} and ref_table = ${p.table} and role = ${p.role}
                and scope_mode = ${p.scope_mode ?? 'all'} and operation in ${sql(Object.keys(p.operations))}
              union
              select p.row_id from permission p join withdrawn w on p.parent_permission = w.row_id
                where p.owner_app = ${name}
            )
            select row_id from withdrawn`).map((row) => String(row.row_id))
          // Someone's deeper grant needs one of these: deleting it would end that
          // too, with nothing to show for it. Refused while nothing has changed.
          const held = closure.length ? await sql`select distinct role from permission
            where (requires_permission in ${sql(closure)} or parent_permission in ${sql(closure)})
              and owner_app is distinct from ${name} order by role` : []
          if (held.length)
            refuse(`Deeper access of ${held.map((d) => String(d.role)).join(', ')} depends on the grant to ${p.role} on ${p.table} that this upgrade withdraws. Remove those Permission Rows first, then upgrade`)
          const gone = closure.length ? await sql`delete from permission where row_id in ${sql(closure)} returning row_id` : []
          for (const g of gone) {
            await sql`delete from featherbase.permission_column where parent = ${String(g.row_id)}`
            await sql`update installed_app set perms = perms - ${String(g.row_id)} where name = ${name}`
          }
          if (gone.length)
            await logActivity(actor, `app_grant_withdrawn ${name}@${version}: ${p.role} on ${p.table} (${gone.length} contributions)`.slice(0, 140))
        }
        const adopted: Adoption[] = []
        const losses = await applyMigrations(prepared.pending, name, actor, { ownsClient: typeof prepared.target.manifest.client === 'string', featherbase: Object.keys(prepared.target.manifest.records ?? {}), adopted })
        for (const adoption of adopted) await logActivity(actor, adoptionLine(name, version, adoption))
        // #1418: its read-only copies follow its declaration, before its grants, so a grant may name one.
        await syncAppCopies(name, prepared.target.manifest.datasets)
        // Counts only, never values: what each destructive step removed.
        for (const loss of losses)
          await logActivity(actor, `app_data_removed ${name}@${version}: ${describeLoss(loss)}`.slice(0, 140))
        if (prepared.granted.length || prepared.newRoles.length) {
          const created = await provisionGrants({ name, roles: prepared.target.manifest.roles, runtime_package: true }, prepared.granted)
          await sql`update installed_app set roles = roles || ${sql.json(created.roles)}, perms = perms || ${sql.json(created.perms)} where name = ${name}`
          for (const role of created.roles)
            await logActivity(actor, `app_role_added ${name}@${version}: ${role}`.slice(0, 140))
          for (const p of prepared.granted)
            await logActivity(actor, `app_grant_added ${name}@${version}: ${grantWords(p)}`.slice(0, 140))
        }
        // #1453: roles this version first declares the org chart gives are turned on (ships on), as its preview said
        if (prepared.plan.orgChartRoles.added.length)
          await (await import('./org-chart-roles')).seedOrgChartRules(name, prepared.plan.orgChartRoles.added, actor, version)
        await sql`update installed_app set package_version = ${version}, artifact_digest = ${prepared.target.digest},
          manifest = ${sql.json(prepared.target.app.runtime_manifest as never)},
          migration_ledger = ${sql.json(prepared.ledger)}, activation_pending = true,
          previous_artifact = ${sql.json({ version: prepared.prior.version, digest: prepared.prior.digest })},
          upgrade_plan = ${planId} where name = ${name}`
        await syncAppGlossary(name, prepared.target.manifest.glossary, actor)
        // #1505: its declared rows, in step with this version's declaration.
        await syncDeclaredRows(name, version, prepared.target.manifest.tables,
          { prior: prepared.prior.manifest.tables, operations: prepared.pending.flatMap(m => m.operations), actor })
        await applyJobPlan(name, prepared.jobs, prepared.prior.manifest.jobs ?? [], actor)
      })))
    } catch (error) {
      invalidateMeta()
      if (error instanceof AppError) throw error
      refuse('Migration failed; prior version and data are unchanged. Check for schema conflicts before retrying')
    }
    suspendRuntimeApp(name)
    selectPackage(prepared.target)
    // Its jobs wait for activation, like the rest of the app.
    await syncAppJobs(name)
    return { name, version, activationPending: true }
  }, true)
}

export function activateAppUpgrade(name: string, version: string) {
  return appOperation(async () => {
    const [row] = await sql`select * from installed_app where name = ${name} and runtime_package`
    if (!row || row.package_version !== version) refuse('Activate requires the committed package version')
    const target = await verifyArtifact(artifacts.get(`${name}@${version}`))
    if (!matchesInstalled(target, row)) refuse('Restore the exact committed artifact before activation')
    if (row.enabled) await assertOnlyScopeProvider(target)
    selectPackage(target)
    await sql`update installed_app set activation_pending = false where name = ${name}`
    await loadInstalledApps()
    return { name, version, enabled: row.enabled, activationPending: false }
  }, true)
}

/** #651: for each installed app (`name`, `package_version`,
 *  `migration_ledger` rows), the newest version on `paths` newer than the one
 *  installed, as boot would take it, and the migrations upgrading to it runs. */
export async function shippedUpgrades(installed: Record<string, unknown>[], paths: string[]) {
  const shipped = [...(await loadArtifacts(paths)).loaded.values()]
  return installed.flatMap((row) => {
    const newest = shipped.filter(pkg => pkg.name === row.name && compareVersions(pkg.version, String(row.package_version)) > 0)
      .sort((a, b) => compareVersions(b.version, a.version))[0]
    if (!newest) return []
    return [{ name: String(row.name), from: String(row.package_version), to: newest.version,
      ownsClient: typeof newest.manifest.client === 'string',
      featherbase: Object.keys(newest.manifest.records ?? {}),
      migrations: newest.manifest.migrations.slice((row.migration_ledger as unknown[]).length),
      rows: { version: newest.version, target: newest.manifest.tables, prior: (row.manifest as { tables?: DeclaredTable[] } | null)?.tables } }]
  })
}

const removesData = (loss: Loss) => (loss.rows ?? 0) + (loss.childRows ?? 0) + (loss.values ?? 0) > 0

/** #651: the release guard's line for one shipped upgrade that would remove
 *  data on this instance, counted before anything runs; null when it removes
 *  none. Counts only, never values. */
export async function upgradeLossWarning(upgrade: Awaited<ReturnType<typeof shippedUpgrades>>[number]): Promise<string | null> {
  let losses: Loss[]
  try {
    losses = (await countLosses(upgrade.name, upgrade.migrations, { ownsClient: upgrade.ownsClient, featherbase: upgrade.featherbase, rows: upgrade.rows })).filter(removesData)
  } catch (error) {
    return `WARNING: upgrading app ${upgrade.name} from ${upgrade.from} to ${upgrade.to} would fail here: ${(error as Error).message}`
  }
  return losses.length
    ? `WARNING: upgrading app ${upgrade.name} from ${upgrade.from} to ${upgrade.to} removes data here: ${losses.map(describeLoss).join('; ')}`
    : null
}

/** #651 (`cli migrate:rehearse`): run each shipped app upgrade inside the
 *  caller's rolled-back transaction, one savepoint per app, and say what each
 *  removed, or why it would fail. Counts only, never values. */
export async function rehearseAppUpgrades(paths: string[]): Promise<string[]> {
  const installed = await sql`select name, package_version, migration_ledger, manifest from installed_app
    where runtime_package and package_version is not null order by name`
  const lines: string[] = []
  for (const upgrade of await shippedUpgrades(installed, paths)) {
    const label = `app ${upgrade.name} ${upgrade.from} to ${upgrade.to}`
    try {
      const losses = (await sql.begin(() => discardingEffects(() => provisionApp(upgrade.name, async () => {
        const removed = await applyMigrations(upgrade.migrations, upgrade.name, 'Administrator', { ownsClient: upgrade.ownsClient, featherbase: upgrade.featherbase })
        await syncDeclaredRows(upgrade.name, upgrade.rows.version, upgrade.rows.target,
          { prior: upgrade.rows.prior, operations: upgrade.migrations.flatMap(m => m.operations) })
        return removed
      })))).filter(removesData)
      lines.push(`${label}: rehearsed; ${losses.length ? `it removes ${losses.map(describeLoss).join('; ')}` : 'it removes no data'}`)
    } catch (error) {
      lines.push(`${label}: the upgrade would fail: ${errorMessage(error)}`)
    }
  }
  return lines
}

/** #667: an installed app's declared datasets, or undefined when no such app
 *  is installed. */
export async function installedAppDatasets(name: string) {
  const [row] = await sql`select 1 from installed_app where name = ${name} and runtime_package`
  const pkg = packages.get(name)
  return row && pkg ? pkg.manifest.datasets ?? [] : undefined
}

/** A discovered app package's title, for an address that opens it (#488). */
/** #1418: the selected package's declared datasets, parsed. */
export function selectedDatasets(name: string) {
  return packages.get(name)?.manifest.datasets ?? []
}

export function packageTitle(name: string): string | undefined {
  return packages.get(name)?.title
}

/** The Table that opens an app (its catalog gate), for a loaded package. */
export function appEntryTable(name: string): string | undefined {
  return packages.get(name)?.entryTable
}

/** #955: an installed app whose pages this process serves, whoever may open
 *  them: the apps a person can ask for by opening them. */
export async function servedApp(name: string): Promise<{ name: string; title: string } | null> {
  const item = (await listInstalledApps()).find((entry) => entry.name === name)
  const pkg = packages.get(name)
  return item?.active && item.ownPages && pkg?.clientRoot ? { name: pkg.name, title: pkg.title } : null
}

type DeclaredArea = NonNullable<z.infer<typeof manifestSchema>['areas']>[number]

/** #1282 (Codex adversarial round 1): the areas an app declares, as this instance's Tables bear them out. An area's
 *  Tables are usually the instance's own, not the app's, so they are checked here, where they are served: each level a
 *  Table with its title and filter columns, and each one below the first linked to the level above by a Reference to
 *  that level's Table. An area they do not bear out is not offered, so no picker walks a hierarchy that is not there. */
async function realAreas(app: string, areas: DeclaredArea[]): Promise<DeclaredArea[]> {
  const real: DeclaredArea[] = []
  for (const area of areas) {
    const problem = await areaProblem(area)
    if (problem) console.warn(`[app ${app}] area ${area.name} is not offered: ${problem}`)
    else real.push(area)
  }
  return real
}

async function areaProblem(area: DeclaredArea): Promise<string | null> {
  for (const [i, level] of area.levels.entries()) {
    const meta = await getMeta(level.table).catch(() => null)
    if (!meta) return `there is no Table ${level.table}`
    const column = (name: string) => meta.columns.find(c => c.column_name === name)
    const missing = [level.title, ...(level.filters ?? []).map(([name]) => name)].find(name => name !== 'row_id' && !column(name))
    if (missing) return `${level.table} has no column ${missing}`
    const above = area.levels[i - 1]
    const link = above && column(level.parent!)
    if (above && (link?.column_type !== 'Reference' || (link.reference_base ?? link.reference_table) !== above.table))
      return `${level.table}.${level.parent} does not link to ${above.table}`
  }
  return null
}

/** #1385 (slice 5): the declared rows this person may see: a row for some of the app's roles only to those who
 *  hold one. The `roles` field stays on the server. */
async function sidebarFor(user: string, sections: readonly SidebarSection[]): Promise<SidebarSection[]> {
  const gated = sections.some(section => section.items.some(item => item.roles))
  const held = gated ? new Set(await getRoles(user)) : new Set<string>()
  return sections.map(section => ({
    ...section,
    items: section.items.filter(item => !item.roles || item.roles.some(role => held.has(role))).map(({ roles: _roles, ...item }) => item),
  }))
}

export async function appCatalog(user: string) {
  const installed = await listInstalledApps()
  const result = []
  for (const item of installed) {
    const pkg = packages.get(item.name)
    // Its installation declares pages of its own (#659's classification), and
    // this process holds them to serve.
    if (item.active && pkg && await opensApp(item, pkg, user))
      result.push({
        name: pkg.name, title: pkg.title, href: appHref(pkg.name),
        // #1236: the switcher's menu draws each app's icon and one line, in its accent.
        ...(pkg.manifest.summary && { summary: pkg.manifest.summary }),
        ...(pkg.manifest.icon && { icon: pkg.manifest.icon }),
        ...(pkg.manifest.accent && { accent: pkg.manifest.accent }),
        // #1237: where the app shows one of its rows, for the record page's "Open in <App>".
        ...(pkg.manifest.recordPages && { recordPages: pkg.manifest.recordPages }),
        // #1282: the areas its people pick on the trees, for the area picker.
        ...(pkg.manifest.areas && { areas: await realAreas(pkg.name, pkg.manifest.areas) }),
        ...(pkg.manifest.tabs && { tabs: appTabLinks(appHref(pkg.name), pkg.manifest.tabs.items) }),
        // #1385 (slice 4): the app's own sidebar sections, addresses under its root.
        ...(pkg.manifest.sidebar && { sidebar: sidebarSectionsUnder(appHref(pkg.name), await sidebarFor(user, pkg.manifest.sidebar.sections)) }),
      })
  }
  return result
}

/** Whether `user` may open the app's own pages: installed, active, with pages of its own this process serves, its entry
 *  Table readable and its gate passed. The app switcher lists exactly these. */
async function opensApp(item: { active: boolean; ownPages?: boolean }, pkg: RuntimePackage, user: string) {
  return item.active && !!item.ownPages && !!pkg.clientRoot && await hasPermission(user, pkg.entryTable, 'read') && await passesGate(pkg, user)
}

/** #1282: the names of the apps `user` may open, as the app switcher lists them. */
export async function appsUserMayOpen(user: string): Promise<Set<string>> {
  const names = new Set<string>()
  for (const item of await listInstalledApps()) {
    const pkg = packages.get(item.name)
    if (pkg && await opensApp(item, pkg, user)) names.add(pkg.name)
  }
  return names
}

/** #1282 C10–C11: the app that works out sections about a record of `table` (its manifest's `people.sections`, so a
 *  Person only), for `user`: only an installed, active app the user may open (its entry Table and its own gate). */
export async function workedOutDeclarationFor(table: string, user: string): Promise<{ app: string; version: string; read: string } | null> {
  for (const item of await listInstalledApps()) {
    const pkg = packages.get(item.name)
    const sections = table === 'Person' ? pkg?.manifest.people?.sections : undefined
    if (!item.active || !pkg || !sections) continue
    if (!(await hasPermission(user, pkg.entryTable, 'read')) || !(await passesGate(pkg, user))) return null
    return { app: pkg.name, version: pkg.version, read: sections }
  }
  return null
}

/** #1282: the app that explains records of `table` (its manifest's `why`), for
 *  `user`: only an installed, active app the user may open (its entry Table and
 *  its own gate). None when no such app declares one. */
export async function whyDeclarationFor(table: string, user: string): Promise<{ app: string; version: string; explain: string; may: string; label: string } | null> {
  for (const item of await listInstalledApps()) {
    const pkg = packages.get(item.name)
    const why = pkg && Object.hasOwn(pkg.manifest.why ?? {}, table) ? pkg.manifest.why![table]! : undefined
    if (!item.active || !pkg || !why) continue
    if (!(await hasPermission(user, pkg.entryTable, 'read')) || !(await passesGate(pkg, user))) return null
    return { app: pkg.name, version: pkg.version, explain: why.explain, may: why.may, label: why.label ?? WHY_DEFAULT_LABEL }
  }
  return null
}

/** #1340: whether `read` describes or previews rows of one of `app`'s Tables (its manifest's `records`). Such a read
 *  answers only through /api/records, which checks who may read what and scrubs its answer; run raw it would skip both. */
export function isRecordsRead(app: string, read: string): boolean {
  const records = packages.get(app)?.manifest.records ?? {}
  return Object.values(records).some((r) => r.describe === read || Object.values(r.previews ?? {}).includes(read))
}

/** #1340: the app that describes rows of `table` (its manifest's `records`), for `user`, on the same terms as a
 *  Why: an installed, active app the user may open. None when no such app declares one. */
export async function recordsDeclarationFor(table: string, user: string): Promise<{ app: string; version: string; describe?: string; previews: Record<string, string> } | null> {
  for (const item of await listInstalledApps()) {
    const pkg = packages.get(item.name)
    const records = pkg && Object.hasOwn(pkg.manifest.records ?? {}, table) ? pkg.manifest.records![table]! : undefined
    if (!item.active || !pkg || !records) continue
    if (!(await hasPermission(user, pkg.entryTable, 'read')) || !(await passesGate(pkg, user))) return null
    return { app: pkg.name, version: pkg.version, describe: records.describe, previews: records.previews ?? {} }
  }
  return null
}

/** #1046: the app's own gate check, as `user`, failing closed: only an
 *  answer of exactly `true` passes. An app without one passes. */
async function passesGate(pkg: RuntimePackage, user: string): Promise<boolean> {
  const gate = pkg.manifest.access?.gate
  if (!gate) return true
  try {
    const answer = await withAppIdentity(pkg.name, pkg.version, () => runPackageRead(pkg.name, gate, { payload: {} }, user)) as { result?: unknown }
    return answer?.result === true
  } catch {
    return false
  }
}

/** #1046: the roles an app names as approving access to it, and the page of
 *  its own where they see who is waiting. */
export function accessApprovers(name: string): { roles: readonly string[]; page?: string } {
  const access = packages.get(name)?.manifest.access
  return { roles: access?.approvers ?? [], ...(access?.page ? { page: `${appHref(name)}${access.page}` } : {}) }
}

/** #1173: the apps loaded here that say how their own access is given. */
export function accessGrantApps(): { app: string; title: string; read: string; action: string; opener?: string }[] {
  return [...packages.values()].flatMap((pkg) => {
    const grant = pkg.manifest.access?.grant
    return grant ? [{ app: pkg.name, ...grant }] : []
  })
}

/** #1222: the apps loaded here that let a role view as another person, and
 *  the read each finds people with. */
/** #1267: the apps that describe people, each with the read that does it. */
export function peopleDescribers(): { app: string; describe: string }[] {
  return [...packages.values()].flatMap((pkg) => pkg.manifest.people?.describe ? [{ app: pkg.name, describe: pkg.manifest.people.describe }] : [])
}

export function viewAsApps(): { app: string; role: string; people: string; actRole?: string }[] {
  return [...packages.values()].flatMap((pkg) => pkg.manifest.viewAs ? [{ app: pkg.name, ...pkg.manifest.viewAs }] : [])
}

/** #1173: run an app's declared grant read or action as `user`, as the app's
 *  loaded version, and return its result. */
export async function runGrant(app: string, kind: 'read' | 'action', name: string, input: unknown, user: string): Promise<unknown> {
  const pkg = packages.get(app)
  if (!pkg) throw new AppError('NotFoundError', 'App is unavailable')
  const answer = await withAppIdentity(pkg.name, pkg.version, () =>
    kind === 'read' ? runPackageRead(app, name, input, user) : runPackageAction(app, name, input, user)) as { result?: unknown }
  return answer.result
}

/** #1008: the installed apps this person can't open, and the roles that would
 *  open each. Being without access must not read as the app not being there, so
 *  a System Manager is told; nothing here decides what opens (appCatalog does).
 *  Apps turned off aren't listed: the Apps page says so. */
export async function closedApps(user: string) {
  const open = new Set((await appCatalog(user)).map((entry) => entry.name))
  const result = []
  for (const item of await listInstalledApps()) {
    const pkg = packages.get(item.name)
    if (item.active && item.ownPages && pkg?.clientRoot && !open.has(pkg.name))
      result.push({ name: pkg.name, title: pkg.title, roles: (await tableAccessPolicy(pkg.entryTable))?.roles ?? [] })
  }
  return result
}

/** #642 (E8): an app's controls for the shared top bar, each picker with its
 *  options: the answer of the app's own read, run for `user` under their own
 *  scope, as the serving version (the platform draws the bar, not the app's
 *  client, so there is no client version to name). */
export async function appBar(name: string, user: string, address: Readonly<Record<string, string>> = {}) {
  // The bar is drawn on the app's own pages: the same gate as serving them.
  // The request holds no lifecycle lock (index.ts), so the check takes its
  // own; each read below takes it again only while it authorizes.
  const pkg = await appOperation(async () => {
    if (!(await appCatalog(user)).some((entry) => entry.name === name))
      throw new AppError('NotFoundError', 'App is unavailable')
    return packages.get(name)!
  })
  const controls = []
  for (const { picker, options, sets, hiddenWhen, dependsOn } of pkg.manifest.bar ?? []) {
    const payload = Object.fromEntries((dependsOn ?? []).filter(key => address[key]).map(key => [key, address[key]]))
    let result: unknown
    try {
      ({ result } = await withAppIdentity(name, pkg.version, () => runPackageRead(name, options, { payload }, user)) as { result: unknown })
    } catch (error) {
      // A person the read refuses (no role for it, no places) has nothing to
      // choose; the read has already logged the refusal.
      if (!(error instanceof AppError && error.type === 'PermissionError')) throw error
      result = []
    }
    const parsed = barOptions.safeParse(result)
    if (!parsed.success)
      throw new AppError('InternalError', `App ${name}'s read ${options} answered options the bar cannot show: it must answer a list of { value, label }, both text`)
    controls.push({ picker, sets, options: parsed.data, ...(hiddenWhen ? { hiddenWhen } : {}), ...(dependsOn ? { dependsOn } : {}) })
  }
  return { controls }
}

export async function appAsset(name: string, asset: string, user: string, clientNavigation = false) {
  const catalog = await appCatalog(user)
  if (!catalog.some((entry) => entry.name === name))
    throw new AppError('NotFoundError', 'App is unavailable')
  const pkg = packages.get(name)!
  try {
    let file: string
    try {
      file = await contained(pkg.clientRoot!, asset || 'index.html')
      if (!(await stat(file)).isFile()) throw new Error('Not a file')
    } catch (error) {
      if (!clientNavigation || !asset || asset.includes('.')) throw error
      file = await contained(pkg.clientRoot!, 'index.html')
    }
    // A fallback index.html that is not a file fails readFile below: not found.
    const clientEntry = file === await contained(pkg.clientRoot!, 'index.html')
    return { file, bytes: await readFile(file), catalog, clientEntry, frameOrigins: pkg.manifest.frameOrigins ?? [], accent: pkg.manifest.accent }
  } catch {
    throw new AppError('NotFoundError', 'App asset not found')
  }
}
