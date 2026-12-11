// Literal artifact-order proof. Only the dedicated, stamped *_e2e database
// is disposable; never point this command at a development database.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createHash, randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { createRequire } from 'node:module'
import { seedTasker, TASKER_SCENARIOS } from './seed-tasker-development.mjs'
import { proveTaskerAcceptance } from './prove-tasker-acceptance.mjs'
import { rowHref } from '../packages/shared/src/app-routes.ts'

const root = resolve(import.meta.dirname, '..')
const taskerPackage = JSON.parse(await readFile(resolve(root, 'example-apps/tasker/package.json'), 'utf8'))
const requireWeb = createRequire(resolve(root, 'apps/web/package.json'))
const { chromium, expect } = requireWeb('@playwright/test')
const { default: postgres } = requireWeb('postgres')
const database = process.env.RUNTIME_PROOF_DATABASE_URL ?? 'postgres://postgres:postgres@127.0.0.1:5432/featherbase_runtime_proof_e2e'
assert(new URL(database).pathname.endsWith('_e2e'), 'Proof database must end in _e2e')
const port = process.env.RUNTIME_PROOF_PORT ?? '8496'
const origin = `http://localhost:${port}`
const env = { ...process.env, DATABASE_URL: database, FEATHERBASE_ENV: 'test', PORT: port }
await mkdir(resolve(root, 'dist'), { recursive: true })
const output = await mkdtemp(resolve(root, 'dist/runtime-proof-'))
const core = resolve(output, 'core')
const coverageDirectory = process.env.VITE_COVERAGE === 'true' ? resolve(root, 'coverage/tasker/packaged') : null
if (coverageDirectory) await rm(coverageDirectory, { recursive: true, force: true })
const coverageWrites = []
async function collectContext(context) {
  if (!coverageDirectory) return
  await mkdir(coverageDirectory, { recursive: true })
  await context.exposeBinding('__saveTaskerCoverage', async (_source, json) => {
    const map = Object.fromEntries(Object.entries(JSON.parse(json)).filter(([file]) => file.includes('/example-apps/tasker/')))
    if (!Object.keys(map).length) return
    const write = writeFile(resolve(coverageDirectory, `${randomUUID()}.json`), JSON.stringify(map))
    coverageWrites.push(write)
    await write
  })
  await context.addInitScript(() => {
    const key = '__taskerPackagedCoverage'
    const previous = sessionStorage.getItem(key)
    if (previous) {
      sessionStorage.removeItem(key)
      void window.__saveTaskerCoverage(previous)
    }
    addEventListener('pagehide', () => {
      if (window.__coverage__) sessionStorage.setItem(key, JSON.stringify(window.__coverage__))
    })
  })
}
async function flushContext(context) {
  if (!coverageDirectory) return
  for (const page of context.pages()) await page.evaluate(async () => {
    if (window.__coverage__) await window.__saveTaskerCoverage(JSON.stringify(window.__coverage__))
  })
  await Promise.all(coverageWrites)
}
function run(command, args, cwd = root) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed`)
}
async function digest(directory) {
  const hash = createHash('sha256')
  async function walk(dir) {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a,b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) continue
      const file = resolve(dir, entry.name)
      if (entry.isDirectory()) await walk(file)
      else hash.update(file.slice(directory.length)).update(await readFile(file))
    }
  }
  await walk(directory)
  return hash.digest('hex')
}

// Freeze core FIRST. tsc preserves boot-discovered controller/job modules.
run('pnpm', ['--filter', 'web', 'build'])
run('pnpm', ['--filter', 'server', 'exec', 'tsc', '--noEmit', 'false', '--rootDir', 'src', '--outDir', resolve(core, 'apps/server/src')])
run('pnpm', ['--filter', 'shared', 'exec', 'tsc', '--noEmit', 'false', '--rootDir', '.', '--outDir', resolve(core, 'packages/shared')])
// tsc keeps extensionless imports. Make emitted JS resolve files rather than
// same-named controller/job directories; the source tree is never rewritten.
for (const entry of await readdir(core, { recursive: true })) {
  if (!entry.endsWith('.js')) continue
  const file = resolve(core, entry)
  const code = await readFile(file, 'utf8')
  await writeFile(file, code.replace(/((?:from\s*|import\s*(?:\(\s*)?)['"])(\.[^'"]+)(['"])/g,
    (match, prefix, specifier, quote) => existsSync(resolve(dirname(file), `${specifier}.js`))
      ? `${prefix}${specifier}.js${quote}` : match))
}
await cp(resolve(root, 'apps/web/dist'), resolve(core, 'apps/web/dist'), { recursive: true })
await writeFile(resolve(core, 'package.json'), '{"type":"module"}')
await writeFile(resolve(core, 'packages/shared/package.json'), '{"name":"shared","type":"module","main":"src/index.js"}')
await symlink(resolve(root, 'packages/shared/node_modules'), resolve(core, 'packages/shared/node_modules'))
await mkdir(resolve(core, 'apps/server/node_modules'))
for (const name of await readdir(resolve(root, 'apps/server/node_modules'))) {
  await symlink(name === 'shared' ? resolve(core, 'packages/shared') : resolve(root, 'apps/server/node_modules', name),
    resolve(core, 'apps/server/node_modules', name))
}
const before = await digest(core)
const sharedBefore = await digest(resolve(root, 'packages/shared'))
console.log(`CORE FROZEN ${before}`)

// Only now build and deliver the packages. Runtime reads the unpacked npm
// tarballs, not source directories or a workspace module import.
run('pnpm', ['apps:prepare'])
const paths = []
for (const [name, folder] of [['tasker', 'example-apps/tasker'], ['other', 'test-apps/other'], ['action-proof', 'test-apps/action-proof']]) {
  const destination = resolve(output, name)
  await mkdir(destination)
  run('npm', ['pack', '--pack-destination', destination], resolve(root, folder))
  const archive = (await readdir(destination)).find(file => file.endsWith('.tgz'))
  run('tar', ['-xzf', resolve(destination, archive), '-C', destination])
  paths.push(resolve(destination, 'package'))
}
run('pnpm', ['--filter', 'server', 'e2e:reset'])
run('pnpm', ['--filter', 'server', 'migrate'])
let server
let browser
async function start(configured, refusedApps = []) {
  let diagnostics = ''
  const preload = coverageDirectory ? ['--import', resolve(root, 'tools/collect-runtime-proof-coverage.mjs')] : []
  server = spawn(process.execPath, [...preload, resolve(core, 'apps/server/src/index.js')], {
    cwd: resolve(root, 'apps/server'), env: { ...env, FEATHERBASE_APP_PATHS: JSON.stringify(configured),
      ...(coverageDirectory ? { RUNTIME_PROOF_COVERAGE_DIRECTORY: coverageDirectory } : {}) }, stdio: ['ignore', 'inherit', 'pipe'],
  })
  server.stderr.on('data', (chunk) => {
    diagnostics += chunk.toString()
    process.stderr.write(chunk)
  })
  for (let attempt = 0; attempt < 100; attempt++) {
    if (refusedApps.length && server.exitCode !== null) {
      assert.notEqual(server.exitCode, 0, 'Missing installed code must refuse startup')
      for (const app of refusedApps) assert(diagnostics.includes(`App ${app} is installed and enabled, but this release does not ship it`), diagnostics)
      return
    }
    assert.equal(server.exitCode, null, 'Frozen server exited before ready')
    if (await fetch(`${origin}/api/ping`).then(r => r.ok).catch(() => false)) {
      assert.equal(refusedApps.length, 0, 'Server started without its exact installed app artifact')
      return
    }
    await new Promise(resolve => setTimeout(resolve, 100))
  }
  throw new Error('Frozen server did not become ready')
}
async function stop() {
  if (!server || server.exitCode !== null) return
  const exited = once(server, 'exit')
  server.kill('SIGTERM')
  const [code, signal] = await exited
  assert(code === 0 || signal === 'SIGTERM', 'Proof server shutdown (including coverage flush) failed')
}
let token
async function api(path, body, status = 200, appVersion = `tasker@${taskerPackage.version},actionproof@1.1.0`) {
  const response = await fetch(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(appVersion ? { 'X-Featherbase-App-Version': appVersion } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const result = await response.json()
  assert.equal(response.status, status, JSON.stringify(result))
  return result
}
try {
  await start(paths)
  token = (await api('/api/login', { usr: 'Administrator', pwd: process.env.ADMIN_PASSWORD ?? 'admin' })).token
  for (const name of ['tasker', 'other']) await api('/api/install_app', { name }, 201)
  await api('/api/install_app', { name: 'actionproof' }, 201)
  const actionSource = await api('/api/save_row', { table: 'actionproof.work', row: { row_id: 'packaged-source', title: '73 packed units' } }, 201)
  const actionRequest = { idempotencyKey: 'packaged-action', payload: { source: actionSource.row_id, updatedAt: actionSource.updated_at } }
  await api('/api/app_actions/actionproof/transform', { ...actionRequest, payload: { ...actionRequest.payload, fail: true } }, 500)
  assert.equal((await api('/api/table/actionproof.destination')).total, 0)
  const actionResults = await Promise.all(Array.from({ length: 8 }, () => api('/api/app_actions/actionproof/transform', actionRequest)))
  for (const result of actionResults) assert.deepEqual(result, actionResults[0])
  assert.equal((await api('/api/table/actionproof.destination')).total, 1)
  const actionActivity = await api(`/api/activity/actionproof.work/${actionSource.row_id}`)
  assert.equal(actionActivity.comments.length, 1)
  assert.equal(actionActivity.versions.length, 1)
  const retainedSource = await api('/api/save_row', { table: 'actionproof.work', row: { row_id: 'packaged-retained', title: 'Retain 47 units' } }, 201)
  for (const file_name of ['invoice-17.txt', 'photo-43.png'])
    await api('/api/save_row', { table: 'File', row: { file_name, ref_table: 'actionproof.work', ref_name: retainedSource.row_id } }, 201)
  await api('/api/save_row', { table: 'Share', row: { share_table: 'actionproof.work', share_name: retainedSource.row_id, person: 'Administrator', read: true } }, 201)
  const retentionRequest = { idempotencyKey: 'packaged-retention', payload: { source: retainedSource.row_id, updatedAt: retainedSource.updated_at, explain: true } }
  await api('/api/app_actions/actionproof/transform', { idempotencyKey: 'retention-rollback', payload: { ...retentionRequest.payload, fail: true } }, 500)
  const retentionResult = await api('/api/app_actions/actionproof/discard', retentionRequest)
  assert.deepEqual(retentionResult, { result: { deleted: false, counts: { comments: 0, versions: 0, references: 0, files: 2, shares: 1 } } })
  assert.equal((await api('/api/table/actionproof.destination')).total, 1)
  const seeded = await seedTasker({
    baseUrl: origin,
    password: process.env.ADMIN_PASSWORD ?? 'admin',
    expectedEnvironment: 'test',
    log: (message) => console.log(`SEEDED ${message}`),
  })
  await api('/api/save_row', { table: 'tasker.task', row: {
    task_title: 'Impossible dual destination',
    project: seeded.projects['DEV-TASKER-PROJECT-STOCK-REVIEW'],
    personal_tasks_owner: 'Administrator',
  } }, 417)
  browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  // #1227: below 48rem the shared sidebar is a drawer, closed until the top bar's menu opens it;
  // choosing a destination closes it again. Wider, the sidebar is always there.
  const goTo = async (page, nav, exact = typeof nav === 'string') => {
    if ((page.viewportSize()?.width ?? 1440) < 768) await page.getByRole('button', { name: 'Toggle menu' }).click()
    // #1385: the rows are links the shared sidebar draws from Tasker's data. A link opens its page when the
    // address changes, a moment after the click: wait until the row is the open one.
    // An app's own row, not the Recently Opened entry of the same name (#1549).
    const row = page.locator('featherbase-sidebar [data-sidebar-section]').getByRole('link', { name: nav, exact })
    await row.click()
    // At phone width the drawer closes, which takes the rows out of the accessibility tree: read the open one by its words.
    const open = page.locator('featherbase-sidebar a[aria-current="page"]')
    await (exact || typeof nav !== 'string' ? expect(open).toHaveText(nav) : expect(open).toContainText(nav))
  }
  await collectContext(context)
  const page = await context.newPage()
  const selectedTask = seeded.tasks['DEV-TASKER-TASK-INVOICE-MISMATCH']
  const deepLink = `${origin}/tasker/?review=deep-link&note=37%20cartons%2F83&review=again#task=${selectedTask}`
  async function proveSignedOutReturn(target, requested, screenshot) {
    await target.goto(requested)
    await target.waitForURL(url => url.pathname === '/featherbase/login')
    await target.locator('input[name=email]').fill('Administrator')
    await target.locator('input[name=password]').fill(process.env.ADMIN_PASSWORD ?? 'admin')
    await target.locator('button[type=submit]').click()
    await expect(target).toHaveURL(deepLink)
    await expect(target.getByRole('region', { name: 'Task detail content' })).toContainText('Triage supplier invoice mismatch')
    if (coverageDirectory) assert(await target.evaluate(() =>
      Object.keys(window.__coverage__ ?? {}).some((file) => file.endsWith('/tasker/src/main.tsx'))),
    'Packaged Tasker has no source instrumentation; rebuild with VITE_COVERAGE=true')
    await target.screenshot({ path: resolve(output, screenshot), fullPage: true })
  }
  await proveSignedOutReturn(page, deepLink, 'signed-out-deep-link-return.png')
  const slashlessContext = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  await collectContext(slashlessContext)
  try {
    await proveSignedOutReturn(await slashlessContext.newPage(), deepLink.replace('/tasker/?', '/tasker?'), 'signed-out-slashless-return.png')
  } finally { await flushContext(slashlessContext); await slashlessContext.close() }
  await page.goto(`${origin}/admin/Person?proof=compatibility#deep-link`)
  await expect(page).toHaveURL(`${origin}/featherbase/admin/Person?proof=compatibility#deep-link`)
  // The app switcher is the same menu as on platform pages (#1236): named for
  // the app, and Featherbase is one of its choices.
  await page.goto(`${origin}/tasker/`)
  await expect(page).toHaveURL(`${origin}/tasker/`)
  const switcher = page.getByRole('button', { name: /^Switch application: / })
  await expect(switcher).toHaveAccessibleName('Switch application: Tasker')
  await switcher.click()
  await page.locator('[data-testid="app-switcher-item"][data-app="featherbase-admin"]').click()
  await expect(page).toHaveURL(/\/featherbase\/admin(?:\/|$)/)
  await page.goto(`${origin}/tasker/`)
  await proveTaskerAcceptance({ page, api, expect, output, origin })
  await expect(page.getByText('Triage supplier invoice mismatch')).toBeVisible()
  await expect(page.getByText('Collect ideas for the Monday review')).toBeVisible()
  await expect(page.getByText('Blocked until the warehouse confirms the night-shift roster.')).toBeVisible()
  const urgentInbox = page.locator('article').filter({ hasText: 'Triage supplier invoice mismatch' })
  const ordinaryInbox = page.locator('article').filter({ hasText: 'Collect ideas for the Monday review' })
  await expect(urgentInbox.getByRole('button', { name: /Remove urgent flag/ })).toHaveText(/Urgent/)
  await expect(ordinaryInbox.getByRole('button', { name: /Mark urgent/ })).toHaveText(/Not urgent/)
  await page.screenshot({ path: resolve(output, 'seeded-inbox.png'), fullPage: true })

  await goTo(page, /My Work/)
  const workTitles = await page.locator('main article a[href*="#task="]').allTextContents()
  assert.deepEqual(workTitles.slice(0, 3), TASKER_SCENARIOS.focus.map(id => TASKER_SCENARIOS.tasks.find(task => task.row_id === id).task_title))
  await page.screenshot({ path: resolve(output, 'seeded-my-work.png'), fullPage: true })

  await goTo(page, 'Projects', false)
  await goTo(page, /^September Stock Review(?: ?\d+)?$/)
  await expect(page.getByText('Reconcile the first stock variance')).toBeVisible()
  await expect(page.getByLabel('Starred projects').getByRole('button', { name: 'September stock review' })).toBeVisible()
  await page.getByRole('button', { name: 'Rename' }).click()
  await page.getByRole('textbox', { name: 'Rename project' }).fill('Stock review — September')
  await page.getByRole('textbox', { name: 'Rename project' }).press('Enter')
  await expect(page.getByRole('heading', { name: 'Stock review — September' })).toBeVisible()
  const unassignedProjectTask = page.locator('article').filter({ hasText: 'Photograph the receiving bay' })
  await unassignedProjectTask.getByRole('button', { name: 'Take it' }).click()
  await expect(unassignedProjectTask.getByRole('button', { name: 'Take it' })).toHaveCount(0)

  await goTo(page, 'Together', false)
  await expect(page.getByRole('heading', { name: /Unassigned/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Administrator/ })).toBeVisible()
  await expect(page.getByText('Archive last month’s launch checklist')).toHaveCount(0)
  await page.screenshot({ path: resolve(output, 'together.png'), fullPage: true })

  await goTo(page, /My Work/)
  const seededTask = page.locator('article').filter({ hasText: 'Reconcile the first stock variance' })
  const seededDone = seededTask.getByRole('checkbox', { name: 'Mark Reconcile the first stock variance done' })
  await seededDone.click()
  await expect(seededDone).toBeChecked()
  await expect(seededTask.getByRole('combobox', { name: 'State for Reconcile the first stock variance' })).toHaveValue('Done')
  await seededDone.click()
  await expect(seededDone).not.toBeChecked()
  await expect(seededTask.getByRole('combobox', { name: 'State for Reconcile the first stock variance' })).toHaveValue('In progress')

  await goTo(page, /Inbox/)
  const capture = page.getByRole('textbox', { name: 'Quick capture' })
  await capture.fill('Package-delivered stock review')
  await capture.press('Enter')
  await expect(page.getByText('Package-delivered stock review')).toBeVisible()
  const packageTaskRow = page.locator('article').filter({ hasText: 'Package-delivered stock review' })
  await packageTaskRow.getByRole('button', { name: 'Take it' }).click()
  await expect(packageTaskRow.getByRole('button', { name: 'Take it' })).toHaveCount(0)
  await page.getByRole('combobox', { name: 'State for Package-delivered stock review' }).selectOption('In progress')
  await expect(page.getByRole('combobox', { name: 'State for Package-delivered stock review' })).toHaveValue('In progress')
  const done = page.getByRole('checkbox', { name: 'Mark Package-delivered stock review done' })
  await done.click()
  await expect(done).toBeChecked()
  await expect(page.getByRole('combobox', { name: 'State for Package-delivered stock review' })).toHaveValue('Done')
  await done.click()
  await expect(done).not.toBeChecked()
  await expect(page.getByRole('combobox', { name: 'State for Package-delivered stock review' })).toHaveValue('In progress')
  await page.screenshot({ path: resolve(output, 'desktop.png'), fullPage: true })
  await page.getByRole('link', { name: 'Package-delivered stock review' }).click()
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Inspector', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Edit task', exact: true }).click()
  await page.getByRole('textbox', { name: 'Description', exact: true }).fill('Delivered after the core artifact was frozen.')
  await page.getByRole('button', { name: 'Save task', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Edit task', exact: true })).toBeVisible()
  await page.getByRole('textbox', { name: 'Your update' }).fill('Verified in the independently built Tasker package.')
  await page.getByRole('button', { name: 'Post update' }).click()
  await expect(page.getByRole('article').filter({ hasText: 'Verified in the independently built Tasker package.' })).toBeVisible()
  await expect(page.getByTestId('task-activity')).toContainText('description: empty → Delivered after the core artifact was frozen.')
  const inspectorBox = await page.getByRole('complementary', { name: 'Task details' }).boundingBox()
  const captureBox = await capture.boundingBox()
  assert(inspectorBox && captureBox)
  assert(
    captureBox.x + captureBox.width <= inspectorBox.x,
    `Task inspector overlaps quick capture: ${JSON.stringify({ captureBox, inspectorBox })}`,
  )
  await page.screenshot({ path: resolve(output, 'inspector.png'), fullPage: true })
  await page.getByRole('button', { name: 'Focus', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Focused task details' })).toBeVisible()
  await page.screenshot({ path: resolve(output, 'focus-detail.png'), fullPage: true })
  await page.getByRole('button', { name: 'Compact', exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'Focused task details' })).toHaveCount(0)
  await page.screenshot({ path: resolve(output, 'compact-detail.png'), fullPage: true })
  await page.getByRole('button', { name: 'Inspector', exact: true }).click()
  for (const [width, screenshot] of [[900, 'inspector-tablet.png'], [375, 'inspector-mobile.png']]) {
    await page.setViewportSize({ width, height: 400 })
    const compactInspectorBox = await page.getByRole('complementary', { name: 'Task details' }).boundingBox()
    assert(compactInspectorBox)
    assert.equal(compactInspectorBox.x, 0)
    assert.equal(compactInspectorBox.width, width)
    await expect(page.getByRole('link', { name: 'Close' })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('tasker-compact-inspector-open'))).toBe(true)
    const lockedAt = await page.evaluate(() => ({
      top: document.documentElement.scrollTop,
      bodyTop: document.body.scrollTop,
      locked: document.documentElement.classList.contains('tasker-compact-inspector-open'),
      overflow: getComputedStyle(document.body).overflow,
    }))
    assert(lockedAt.locked)
    assert.equal(lockedAt.overflow, 'hidden')
    const inspector = page.getByRole('complementary', { name: 'Task details' })
    await inspector.evaluate(element => { element.scrollTop = 0 })
    await page.screenshot({ path: resolve(output, screenshot) })
    assert(await inspector.evaluate(element => element.scrollHeight > element.clientHeight))
    await inspector.hover()
    await page.mouse.wheel(0, 250)
    assert.equal(await page.evaluate(() => document.documentElement.scrollTop), lockedAt.top)
    assert.equal(await page.evaluate(() => document.body.scrollTop), lockedAt.bodyTop)
    await inspector.evaluate(element => { element.scrollTop = 100 })
    assert((await inspector.evaluate(element => element.scrollTop)) > 0)
  }
  await page.getByRole('link', { name: 'Close' }).click()
  await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('tasker-compact-inspector-open'))).toBe(false)
  assert(await page.evaluate(() => {
    // The shared shell may scroll body rather than the viewport. Both must
    // unlock after the mobile inspector closes.
    for (const element of [document.scrollingElement, document.body, document.getElementById('root')]) {
      if (element && element.scrollHeight > element.clientHeight) {
        element.scrollTop = 200
        if (element.scrollTop > 0) return true
      }
    }
    return false
  }), 'The application page did not unlock for scrolling after closing Inspector')
  await page.screenshot({ path: resolve(output, 'mobile.png'), fullPage: true })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  const packageFilter = encodeURIComponent(JSON.stringify([['task_title', '=', 'Package-delivered stock review']]))
  const packageTask = (await api(`/api/table/tasker.task?filters=${packageFilter}&fields=%5B%22row_id%22%5D`)).data[0]
  assert(packageTask, 'Captured package task is absent from the API')
  const task = await api(`/api/table/tasker.task/${packageTask.row_id}`)
  assert.equal(task.description, 'Delivered after the core artifact was frozen.')
  await api('/api/save_row', { table: 'other.task', row: { row_id: task.row_id, quantity: 37 } }, 201)
  // App relations are API-only: no database role but their owner holds any privilege on them.
  const owner = postgres(database, { max: 1 })
  try {
    for (const relation of ['other.task', 'tasker.task']) {
      const [{ grants }] = await owner`select count(*)::int as grants from pg_class c, aclexplode(c.relacl) a
        where c.oid = ${relation}::regclass and a.grantee <> c.relowner`
      assert.equal(grants, 0, `${relation} grants a non-owner role access`)
    }
  } finally { await owner.end() }
  await api('/api/set_app_enabled', { name: 'tasker', enabled: false })
  // The browser is still open: this is a stale client, not just a new denied GET.
  await capture.fill('Must not save after disabling')
  await capture.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: 'disabled or unavailable' }).first()).toBeVisible()
  await page.screenshot({ path: resolve(output, 'disabled.png'), fullPage: true })
  const taskerAddress = page.url()
  await page.reload()
  // #1328: a turned-off app's address opens the shared Unavailable page; a System Manager is told it is off.
  await page.waitForURL(url => url.pathname === '/featherbase/unavailable' && url.searchParams.get('address')?.startsWith('/tasker/'))
  await expect(page.getByRole('heading', { name: /^Tasker is turned off$/i })).toBeVisible()
  await page.screenshot({ path: resolve(output, 'unavailable.png'), fullPage: true })
  assert.deepEqual((await api('/api/app_catalog')).map(a => a.name), ['other'])
  let other = await api(`/api/table/other.task/${task.row_id}`)
  other = await api('/api/save_row', { table: 'other.task', row: { ...other, quantity: 23 } }, 201)
  assert.equal(other.validation_runs, 2)
  await stop()
  await start(paths)
  assert.deepEqual(await api('/api/app_actions/actionproof/transform', actionRequest), actionResults[0])
  assert.deepEqual(await api('/api/app_actions/actionproof/discard', retentionRequest), retentionResult)
  await api('/api/table/tasker.task', undefined, 403)
  await api('/api/set_app_enabled', { name: 'tasker', enabled: true })
  await api('/api/set_app_enabled', { name: 'tasker', enabled: true })
  assert.equal((await api(`/api/table/tasker.task/${task.row_id}`)).task_state, 'In progress')
  other = await api('/api/save_row', { table: 'other.task', row: { ...other, quantity: 19 } }, 201)
  assert.equal(other.validation_runs, 3)
  // #1328: the browser is on the Unavailable page now; the Tasker address it asked for opens again.
  await page.goto(taskerAddress)
  await expect(page.getByText('Package-delivered stock review')).toBeVisible()
  await stop()
  // #642 E7: outside development, missing exact installed code refuses boot;
  // it is not a healthy server returning unavailable-app responses.
  await start([paths[1]], [`tasker version ${taskerPackage.version}`, 'actionproof version 1.1.0'])
  await start(paths)
  assert.deepEqual(await api('/api/app_actions/actionproof/transform', actionRequest), actionResults[0])
  await writeFile(resolve(output, 'action-evidence.json'), JSON.stringify({
    database: new URL(database).pathname, source: actionSource.row_id,
    result: actionResults[0], concurrentIdenticalRequests: actionResults.length,
    destinationCount: (await api('/api/table/actionproof.destination')).total,
    activity: actionActivity, rollbackBeforeRetry: true, restartReplay: true,
    missingCodeRefused: true, restoredReplay: true,
    retentionResult, retentionRollbackAndRestart: true,
  }, null, 2))
  assert.equal((await api(`/api/table/tasker.task/${task.row_id}`)).description, task.description)
  // Independently prove preserved v1 -> the literal current v2 package.
  // Reset only this same stamped disposable database after stopping the server.
  await stop()
  run('pnpm', ['--filter', 'server', 'e2e:reset'])
  run('pnpm', ['--filter', 'server', 'migrate'])
  const v1 = resolve(output, 'preserved-tasker-v1')
  await cp(resolve(root, 'test-apps/fixtures/tasker-v1'), v1, { recursive: true })
  const v2 = paths[0]
  const v1Digest = await digest(v1)
  const upgradePaths = [v1, v2, ...paths.slice(1)]
  await start([v1, ...paths.slice(1)])
  token = (await api('/api/login', { usr: 'Administrator', pwd: process.env.ADMIN_PASSWORD ?? 'admin' })).token
  await api('/api/install_app', { name: 'tasker' }, 201)
  const projectBefore = await api('/api/save_row', { table: 'tasker.project', row: { project_name: 'Preserved upgrade project' } }, 201)
  const projectId = projectBefore.row_id
  const preservedTask = await api('/api/save_row', { table: 'tasker.task', row: {
    task_title: 'Preserved 37 cartons', project: projectId, assigned_to: 'Administrator', urgent: true, task_state: 'Blocked',
  } }, 201)
  // #800: this proof exercises upload authorization, so explicitly enable
  // that optional UI before freezing the pre-upgrade form.
  await api('/api/save_row', { table: 'Metadata Override', row: {
    table_name: 'tasker.task', property: 'enable_files', value: 'true',
  } }, 201)
  await api('/api/save_row', { table: 'Comment', row: { ref_table: 'tasker.task', ref_name: preservedTask.row_id, content: 'Retain this evidence' } }, 201)
  await page.goto(`${origin}/tasker/`)
  await page.evaluate(token => localStorage.setItem('fc_token', token), token)
  const staleCore = await page.context().newPage()
  await staleCore.goto(`${origin}${rowHref('tasker.task', preservedTask.row_id)}`)
  await expect(staleCore.locator('[data-field="task_title"]')).toHaveValue('Preserved 37 cartons')
  await staleCore.locator('[data-field="description"]').fill('Must not save a pre-upgrade draft')
  async function refuseStaleCore(expectedStatus) {
    const saving = staleCore.waitForResponse(response => response.url().endsWith('/api/save_row') && response.request().method() === 'POST')
    await staleCore.getByTestId('form-save').click()
    assert.equal((await saving).status(), expectedStatus)
    await staleCore.getByRole('tab', { name: 'Activity', exact: true }).click()
    const uploading = staleCore.waitForResponse(response => response.url().endsWith('/api/upload_file'))
    await staleCore.getByTestId('attach-file-input').setInputFiles({ name: 'stale-37.txt', mimeType: 'text/plain', buffer: Buffer.from('Must not attach from obsolete form') })
    assert.equal((await uploading).status(), expectedStatus)
    await expect(staleCore.getByTestId('attach-error')).toBeVisible()
    await staleCore.getByRole('tab', { name: 'Form', exact: true }).click()
  }
  const preferencesBefore = await api('/api/user_settings/tasker.preferences')
  const commentsBefore = await api('/api/table/Comment?limit_page_length=1000')
  await stop()
  await start(upgradePaths)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Tasker v1 upgrade fixture' })).toBeVisible()
  const plan = await api('/api/preview_app_upgrade', { name: 'tasker', version: taskerPackage.version })
  assert.equal(plan.currentVersion, '0.0.1')
  assert.deepEqual(plan.tables, ['tasker.project', 'tasker.discussion', 'tasker.task', 'tasker.recurrence', 'tasker.store', 'tasker.issue', 'tasker.sla_rule', 'tasker.function_head'])
  assert.equal(plan.migrations[0].id, 'project_description')
  // Restart before commit does not silently upgrade.
  await stop()
  await start(upgradePaths)
  assert.deepEqual(await api(`/api/table/tasker.project/${projectId}`), projectBefore)
  const upgrade = { name: 'tasker', version: taskerPackage.version, planId: plan.planId }
  await api('/api/upgrade_app', upgrade)
  await api('/api/table/tasker.project', undefined, 403)
  await refuseStaleCore(403)
  await stop()
  await start(upgradePaths)
  assert.equal((await api('/api/apps')).installed.find(a => a.name === 'tasker').activationPending, true)
  await api('/api/upgrade_app', upgrade)
  const upgradeAdmin = await api('/api/table/Person/Administrator')
  await api('/api/save_row', { table: 'Person', row: { row_id: 'Administrator', updated_at: upgradeAdmin.updated_at, roles: [...upgradeAdmin.roles, { role: 'Tasker Member' }] } }, 201)
  await api('/api/activate_app_upgrade', { name: 'tasker', version: taskerPackage.version })
  await refuseStaleCore(409)
  await staleCore.screenshot({ path: resolve(output, 'stale-core-form-after-upgrade.png'), fullPage: true })
  await staleCore.close()
  // The retained v1 browser cannot write against the upgraded contract.
  const staleBrowser = await page.evaluate(async () => {
    const response = await fetch('/api/save_row', { method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: `Bearer ${localStorage.getItem('fc_token')}`,
      'X-Featherbase-App-Version': 'tasker@0.0.1',
    }, body: JSON.stringify({ table: 'tasker.task', row: { task_title: 'Must not save from v1' } }) })
    return { status: response.status, body: await response.json() }
  })
  assert.equal(staleBrowser.status, 409)
  assert.match(staleBrowser.body.error.message, /was upgraded/)
  const upgradedProject = await api(`/api/table/tasker.project/${projectId}`)
  assert.deepEqual(upgradedProject, { ...projectBefore, description: null, default_verifier: null })
  const description = '## Upgrade proof\n\n**37** cartons; keep the original project.'
  await api('/api/save_row', { table: 'tasker.project', row: { ...upgradedProject, description } }, 201)
  assert.deepEqual(await api('/api/user_settings/tasker.preferences'), preferencesBefore)
  assert.deepEqual(await api('/api/table/Comment?limit_page_length=1000'), commentsBefore)
  await page.reload()
  await goTo(page, 'Projects', true)
  await page.getByRole('button', { name: 'Open project Preserved upgrade project' }).click()
  await expect(page.getByRole('region', { name: 'Project description' })).toContainText('37 cartons')
  await expect(page.getByRole('link', { name: 'Preserved 37 cartons' })).toBeVisible()
  await page.screenshot({ path: resolve(output, 'upgraded-project-markdown.png'), fullPage: true })
  const browserRead = await page.evaluate(async ({ id, version }) => {
    const response = await fetch(`/api/table/tasker.project/${id}`, { headers: { Authorization: `Bearer ${localStorage.getItem('fc_token')}`, 'X-Featherbase-App-Version': `tasker@${version}` } })
    return { status: response.status, row: await response.json() }
  }, { id: projectId, version: taskerPackage.version })
  assert.equal(browserRead.status, 200)
  assert.equal(browserRead.row.description, description)
  const upgradedTask = await api(`/api/table/tasker.task/${preservedTask.row_id}`)
  // 3.2.0 counts existing tasks as acknowledged at midnight on 7 Nov 2026, in the
  // database's time zone, so the instant moves with where the proof runs.
  const acknowledgedOffset = Date.parse(upgradedTask.acknowledged_at) - Date.parse('2026-11-07T00:00:00Z')
  assert.ok(Math.abs(acknowledgedOffset) <= 14 * 3600_000, `Existing tasks count as acknowledged: ${upgradedTask.acknowledged_at}`)
  assert.deepEqual(upgradedTask, {
    ...preservedTask, shared: true, parent_task: null, recurrence: null, occurrence_key: null, completed_at: null,
    store: null, start_date: null, due_date: null,
    verifier: null, acknowledged_at: upgradedTask.acknowledged_at, evidence_note: null, evidence_photo: null,
    submitted_at: null, submitted_by: null, verified_by: null, verified_at: null, return_reason: null, return_count: null,
    original_due_date: null, extension_count: null, extension_reason: null, cancel_reason: null, change_reason: null,
    issue: null,
  })
  const coreFilesFilter = encodeURIComponent(JSON.stringify([['ref_table', '=', 'tasker.task'], ['ref_name', '=', preservedTask.row_id]]))
  assert.equal((await api(`/api/table/File?filters=${coreFilesFilter}`)).total, 0, 'Refused stale uploads left a File document')
  await page.setViewportSize({ width: 1440, height: 960 })
  await page.getByRole('link', { name: 'Preserved 37 cartons', exact: true }).click()
  await page.getByRole('link', { name: 'Attachments and advanced fields in Featherbase ↗' }).click()
  await expect(page).toHaveURL(`${origin}${rowHref('tasker.task', preservedTask.row_id)}`)
  await expect(page.locator('[data-field="task_title"]')).toHaveValue('Preserved 37 cartons')
  await page.locator('[data-field="description"]').fill('Core form confirmed 37 cartons, not 83.')
  await page.getByTestId('form-save').click()
  await expect(page.getByTestId('form-banner')).toHaveText('Saved')
  assert.equal((await api(`/api/table/tasker.task/${preservedTask.row_id}`)).description, 'Core form confirmed 37 cartons, not 83.')
  await page.getByRole('tab', { name: 'Activity', exact: true }).click()
  await page.getByTestId('attach-file-input').setInputFiles({ name: 'core-37.txt', mimeType: 'text/plain', buffer: Buffer.from('37 cartons independently verified') })
  const attachment = page.getByTestId('attachment-row').filter({ hasText: 'core-37.txt' })
  await expect(attachment).toHaveCount(1)
  const fileUrl = await attachment.locator('a').getAttribute('href')
  assert(fileUrl?.startsWith('/files/'))
  const served = await page.request.get(`${origin}${fileUrl}`)
  assert.equal(served.status(), 200)
  assert.equal(await served.text(), '37 cartons independently verified')
  await page.screenshot({ path: resolve(output, 'upgraded-core-form-attachment.png'), fullPage: true })
  await page.setViewportSize({ width: 375, height: 900 })
  // Resizing animates the desktop sidebar off-screen; capture the settled
  // narrow form, not the intermediate drawer covering otherwise valid fields.
  await expect.poll(async () => {
    const sidebar = await page.getByTestId('admin-sidebar').boundingBox()
    return sidebar ? sidebar.x + sidebar.width : Number.POSITIVE_INFINITY
  }).toBeLessThanOrEqual(0)
  await page.getByRole('tab', { name: 'Form', exact: true }).click()
  await page.screenshot({ path: resolve(output, 'upgraded-core-form-mobile.png'), fullPage: true })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Upgraded core form has horizontal page overflow at 375px')
  for (const control of [page.locator('[data-field="task_title"]'), page.locator('[data-field="description"]'), page.getByTestId('form-save')]) {
    const bounds = await control.boundingBox()
    assert(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 375, 'Core form control is horizontally clipped at 375px')
  }
  await page.getByRole('tab', { name: 'Activity', exact: true }).click()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Upgraded Activity tab has horizontal page overflow at 375px')
  const attachmentBounds = await page.getByTestId('attachments-panel').boundingBox()
  assert(attachmentBounds && attachmentBounds.x >= 0 && attachmentBounds.x + attachmentBounds.width <= 375, 'Core attachment panel is horizontally clipped at 375px')
  await page.getByTestId('attachments-panel').scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(output, 'upgraded-core-mobile-attachment.png'), fullPage: true })
  await attachment.hover()
  await attachment.getByTestId('attachment-delete').click()
  await expect(attachment).toHaveCount(0)
  assert.equal((await page.request.get(`${origin}${fileUrl}`)).status(), 404)
  await stop()
  // A prior artifact is not a rollback for the committed installed version.
  await start([v1, ...paths.slice(1)], [`tasker version ${taskerPackage.version}`])
  await start(upgradePaths)
  assert.equal((await api(`/api/table/tasker.project/${projectId}`)).description, description)
  assert.equal(await digest(v1), v1Digest, 'Prior artifact was modified')
  await writeFile(resolve(output, 'upgrade-evidence.json'), JSON.stringify({
    plan, priorArtifact: v1, targetArtifact: v2, priorUnchanged: true,
    browserRead, restartBeforeCommit: true, restartPendingActivation: true,
    staleBrowserRejected: true, restoredTargetAfterMissing: true,
    staleCoreSaveAndUploadRejected: [403, 409], coreFormSaveUploadReadRemove: true,
    signedOutDeepLinkReturned: deepLink, signedOutSlashlessReturn: true,
  }, null, 2))
  assert.equal(await digest(core), before, 'Core changed after package staging')
  assert.equal(await digest(resolve(root, 'packages/shared')), sharedBefore, 'Shared core dependency changed')
  await writeFile(resolve(output, 'evidence.json'), JSON.stringify({ coreHash: before, coreUnchanged: true, stagedPackages: paths, database: new URL(database).pathname, seededScenarios: TASKER_SCENARIOS, seededRows: seeded, journeys: ['install', 'seed', 'inbox-content', 'projects-content', 'project-rename', 'private-project-tabs', 'together', 'private-focus-order', 'urgent-and-not-urgent', 'blocked-explanation', 'invalid-dual-destination', 'capture', 'self-assign', 'complete', 'undo-state-restoration', 'integrated-comment-history', 'three-detail-modes', 'inspect-responsive', 'disable-stale-client', 'restart', 'enable', 'missing-code', 'restore'], screenshots: ['seeded-inbox.png', 'seeded-my-work.png', 'together.png', 'desktop.png', 'inspector.png', 'focus-detail.png', 'compact-detail.png', 'inspector-tablet.png', 'inspector-mobile.png', 'mobile.png', 'disabled.png', 'unavailable.png'] }, null, 2))
  console.log(`PKG-J1 PKG-J2 PASS — frozen core unchanged; evidence: ${output}`)
} finally {
  try {
    if (browser) for (const context of browser.contexts()) await flushContext(context)
  } finally {
    await browser?.close()
    await stop()
  }
}
