#!/usr/bin/env node
/**
 * Proves an app builds outside a platform checkout (#1538):
 *
 *   node tools/prove-app-builds-alone.mjs example-apps/tasker [--keep]
 *   node tools/prove-app-builds-alone.mjs client-apps/jeyarama/dash --repo client-apps/jeyarama
 *
 * --repo names the folder that stands for the app's own repository, when the
 * app shares one with its client's other apps and instances (default: the app
 * folder itself). The packed packages go in its .featherbase/ folder.
 *
 * In a temporary folder, outside any checkout:
 *   1. the committed platform source is laid out with no git and nothing
 *      installed, as a download of one commit is, and packed there
 *      (tools/pack-app-packages.mjs);
 *   2. the committed app (or its --repo) is copied to a folder of its own, and each dependency
 *      it has on a platform folder is pointed at the packed tarball instead;
 *   3. the app is installed, typechecked, built and tested with npm;
 *   4. with --platform-tests, its platform tests run too (`npm run test:platform`):
 *      the real server from the packed test kit, on DATABASE_URL, a test database.
 *
 * It fails if the app's installed @featherbase packages are links (which would
 * mean it still reads a checkout) or if any step fails. --keep leaves the
 * folder for a look.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_PACKAGES } from './pack-app-packages.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)))

/** package.json with every `file:` dependency on a packed package pointed at its tarball. */
export function pointAtTarballs(pkg, appFolder, kit = '.featherbase') {
  const tarballOf = new Map(APP_PACKAGES.map(({ folder, tarball }) => [folder, tarball]))
  const out = structuredClone(pkg)
  const unpacked = []
  for (const field of ['dependencies', 'devDependencies']) {
    for (const [name, spec] of Object.entries(out[field] ?? {})) {
      if (!spec.startsWith('file:')) continue
      const target = path.posix.normalize(path.posix.join(appFolder, spec.slice('file:'.length)))
      const tarball = tarballOf.get(target)
      if (tarball) out[field][name] = `file:${kit}/${tarball}`
      else unpacked.push(`${name} (${spec})`)
    }
  }
  if (unpacked.length) throw new Error(`${appFolder} depends on folders that are not packed: ${unpacked.join(', ')}`)
  return out
}

function run(command, args, cwd) {
  console.log(`\n$ ${command} ${args.join(' ')}   (in ${cwd})`)
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`)
}

function archive(treeish, into) {
  mkdirSync(into, { recursive: true })
  const tar = execFileSync('git', ['archive', '--format=tar', treeish], { cwd: root, maxBuffer: 1 << 30 })
  execFileSync('tar', ['-x', '-C', into], { input: tar })
}

function main(argv) {
  const keep = argv.includes('--keep')
  const repoAt = argv.indexOf('--repo')
  const repoFolder = repoAt < 0 ? undefined : argv[repoAt + 1]
  const [appFolder] = argv.filter((arg, i) => !arg.startsWith('--') && (repoAt < 0 || i !== repoAt + 1))
  if (!appFolder) throw new Error('usage: prove-app-builds-alone.mjs <app folder> [--repo <folder>] [--platform-tests] [--keep]')
  const repo = (repoFolder ?? appFolder).replace(/\/+$/, '')
  if (appFolder !== repo && !appFolder.startsWith(`${repo}/`)) throw new Error(`${appFolder} is not inside --repo ${repo}`)
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const dirty = execFileSync('git', ['status', '--porcelain', '--', appFolder, 'packages', 'tools/pack-app-packages.mjs'], { cwd: root, encoding: 'utf8' }).trim()
  if (dirty) console.warn(`!! uncommitted changes are not part of this proof:\n${dirty}`)

  const work = realpathSync(mkdtempSync(path.join(tmpdir(), 'featherbase-alone-')))
  const platform = path.join(work, 'platform-source')
  const outside = path.join(work, path.basename(repo))
  const app = path.join(outside, path.relative(repo, appFolder))
  const kit = path.posix.join(path.posix.relative(appFolder, repo) || '.', '.featherbase')
  try {
    archive(commit, platform)
    archive(`${commit}:${repo}`, outside)
    run('node', [path.join(platform, 'tools/pack-app-packages.mjs'), path.join(outside, '.featherbase')], work)
    // The source tree has done its job; from here the app has only the tarballs.
    rmSync(platform, { recursive: true, force: true })

    const pkgFile = path.join(app, 'package.json')
    const pkg = pointAtTarballs(JSON.parse(readFileSync(pkgFile, 'utf8')), appFolder, kit)
    writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`)
    // The committed lockfile records links into the checkout; alone, it is written anew.
    rmSync(path.join(app, 'package-lock.json'), { force: true })

    run('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund'], app)
    const all = { ...pkg.dependencies, ...pkg.devDependencies }
    for (const name of Object.keys(all).filter((dep) => all[dep].startsWith(`file:${kit}/`)))
      if (lstatSync(path.join(app, 'node_modules', name)).isSymbolicLink()) throw new Error(`${name} is installed as a link, not from its tarball`)
    if (pkg.scripts?.typecheck) run('npm', ['run', 'typecheck'], app)
    run('npm', ['run', 'build'], app)
    if (pkg.scripts?.test) run('npm', ['test'], app)
    if (argv.includes('--platform-tests')) {
      if (!pkg.scripts?.['test:platform']) throw new Error(`${appFolder} has no test:platform script`)
      if (!process.env.DATABASE_URL) throw new Error('--platform-tests needs DATABASE_URL, a test database of your own')
      run('npm', ['run', 'test:platform'], app)
    }
    for (const built of ['dist/server.mjs', 'dist/client/index.html']) if (!existsSync(path.join(app, built))) throw new Error(`the build left no ${built}`)
    console.log(`\n${appFolder} at ${commit.slice(0, 9)} installed, typechecked, built and tested in ${app}, with no platform checkout.`)
  } finally {
    if (keep) console.log(`kept: ${work}`)
    else rmSync(work, { recursive: true, force: true })
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) } catch (error) {
    console.error(`!! ${error.message}`)
    process.exit(1)
  }
}
