#!/usr/bin/env node
// Used by apps/server/Dockerfile: builds a client instance's apps and lays out
// what its image holds, under the output folder:
//
//   instance-apps/<app>-<version>/        package.json, featherbase.json, dist
//   client-apps/<client>/instances/<instance>/
//
// Only the current version of each app: an upgrade moves from the installed
// record in the database, not from the old version's files (#1178).
//
// A client's apps may live in a repository of their own (#1538), its root
// holding what client-apps/<client>/ holds here: the app folders and
// instances/. Then name that folder:
//
//   node <platform source>/tools/build-instance-apps.mjs <client>/<instance> <output> --client-folder <folder>
//
// Each app there is installed from its own lockfile, which names the packed
// packages (tools/pack-app-packages.mjs), so the platform's source needs no
// install. An app the instance lists from the platform itself (example-apps/…)
// is still built in the platform's source, which then needs its install.
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildApp, DevError, resolveInstance } from './dev.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** The shipped files of a built app, in its own versioned folder. */
export function copyShipped(appRoot, output) {
  const pkg = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8'))
  const manifestFile = pkg.featherbase ?? 'featherbase.json'
  const { name } = JSON.parse(readFileSync(join(appRoot, manifestFile), 'utf8'))
  const target = join(output, 'instance-apps', `${name}-${pkg.version}`)
  for (const file of ['package.json', manifestFile, 'dist'])
    cpSync(join(appRoot, file), join(target, file), { recursive: true })
  return { name, version: pkg.version, target }
}

/** An instance whose client folder is `clientFolder`, not `<platform>/client-apps/<client>`. */
export function instanceInClientFolder(name, clientFolder, platform = root) {
  const [client, instance] = name.split('/')
  const folder = join(clientFolder, 'instances', instance ?? '')
  if (!client || !instance || !existsSync(join(folder, 'instance.json'))) throw new DevError(`No instance "${name}" in ${clientFolder} (looked for instances/${instance}/instance.json)`)
  const declared = JSON.parse(readFileSync(join(folder, 'instance.json'), 'utf8'))
  if (!Array.isArray(declared.apps) || !declared.apps.length) throw new DevError(`${name}: instance.json lists no apps`)
  const own = `client-apps/${client}/`
  const apps = declared.apps.map((path) => {
    const appRoot = path.startsWith(own) ? join(clientFolder, ...path.slice(own.length).split('/')) : join(platform, ...path.split('/'))
    if (!existsSync(join(appRoot, 'featherbase.json'))) throw new DevError(`${name}: instance.json lists ${path}, which has no featherbase.json (looked in ${appRoot})`)
    return { path, root: appRoot, name: JSON.parse(readFileSync(join(appRoot, 'featherbase.json'), 'utf8')).name }
  })
  return { name, client, instance, apps, folder, shippedAs: join('client-apps', client, 'instances', instance) }
}

async function main(argv) {
  const at = argv.indexOf('--client-folder')
  const clientFolder = at < 0 ? undefined : argv[at + 1]
  const [name, output] = argv.filter((arg, i) => !arg.startsWith('--') && (at < 0 || i !== at + 1))
  if (!name || !output || (at >= 0 && !clientFolder)) throw new DevError('usage: build-instance-apps.mjs <client>/<instance> <output folder> [--client-folder <folder>]')
  const found = clientFolder ? instanceInClientFolder(name, resolve(clientFolder)) : resolveInstance(name, root)
  const shippedAs = join('client-apps', found.client, 'instances', found.instance)
  const instance = { ...found, folder: found.folder ?? join(root, shippedAs) }
  const folder = shippedAs
  mkdirSync(output, { recursive: true })
  for (const app of instance.apps) {
    buildApp(app, process.env)
    const { name: built, version } = copyShipped(app.root, output)
    console.log(`built ${built} ${version}`)
  }
  cpSync(instance.folder, join(output, folder), { recursive: true })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`!! ${error instanceof DevError ? error.message : error.stack ?? error}`)
    process.exit(1)
  })
}
