#!/usr/bin/env node
/**
 * Points an app's package.json at the packed packages (#1538), for an app that
 * was written inside this repository and now lives in another:
 *
 *   node tools/point-app-at-packed-packages.mjs <app folder> --as client-apps/acme/board --packages ../.featherbase
 *
 * --as is where the app sits in this repository's layout, which its `file:`
 * dependencies were written from (`file:../../../packages/shop-floor`);
 * --packages is the folder of tarballs (tools/pack-app-packages.mjs), from the
 * app folder. Each such dependency becomes `file:<packages>/<tarball>`. Nothing
 * else in the file changes. Regenerate the lockfile after: `npm install`.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { pointAtTarballs } from './prove-app-builds-alone.mjs'

const argv = process.argv.slice(2)
const option = (name) => { const at = argv.indexOf(name); return at < 0 ? undefined : argv[at + 1] }
const [appFolder] = argv.filter((arg, i) => !arg.startsWith('--') && !argv[i - 1]?.startsWith('--'))
const as = option('--as')
const packages = option('--packages')
if (!appFolder || !as || !packages) {
  console.error('usage: point-app-at-packed-packages.mjs <app folder> --as <its folder in the platform repository> --packages <folder of tarballs, from the app folder>')
  process.exit(1)
}
const file = path.join(appFolder, 'package.json')
const before = readFileSync(file, 'utf8')
const after = pointAtTarballs(JSON.parse(before), as.replace(/\/+$/, ''), packages.replace(/\/+$/, ''))
writeFileSync(file, `${JSON.stringify(after, null, 2)}\n`)
for (const field of ['dependencies', 'devDependencies'])
  for (const [name, spec] of Object.entries(after[field] ?? {})) if (spec.startsWith(`file:${packages.replace(/\/+$/, '')}/`)) console.log(`${name} -> ${spec}`)
