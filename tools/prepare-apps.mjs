#!/usr/bin/env node
// `pnpm apps:prepare`: install and build the apps this repo ships that are their
// own npm projects (Tasker, Tickets and the client app Feather Dash, each with its
// package-lock.json), and build the scope-proof fixture. It does not test them:
// that is each app's `npm test`, and CI's app-tests and unit-web jobs.
//
// They are run with npm, as their lockfiles say, but in npm's own environment.
// pnpm hands its settings to every script it runs as npm_config_* variables
// (npm_config_verify_deps_before_run, npm_config__jsr_registry, …); an npm
// started from that script reads them as npm settings and warns about each
// one it does not know (#692). So the npm_config_* variables are dropped and
// npm reads its settings from .npmrc and its defaults, as it does from a
// shell. An npm setting meant for these installs belongs in .npmrc.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^npm_config_/i.test(key)))

const steps = [
  ['ci', '--prefix', 'example-apps/tasker', '--ignore-scripts'],
  ['run', 'build', '--prefix', 'example-apps/tasker'],
  ['ci', '--prefix', 'example-apps/tickets', '--ignore-scripts'],
  ['run', 'build', '--prefix', 'example-apps/tickets'],
  ['run', 'build', '--prefix', 'test-apps/scope-proof'],
  // A client's apps that its own tests in this checkout install (client-apps/<client>/platform-suite):
  // built only while the client's folder is here (#1570).
  ...['client-apps/jeyarama/dash', 'client-apps/jeyarama/equipment'].filter((app) => existsSync(resolve(root, app, 'package.json')))
    .flatMap((app) => [['ci', '--prefix', app, '--ignore-scripts'], ['run', 'build', '--prefix', app]]),
]
for (const args of steps) {
  // npm is a .cmd file on Windows, which Node runs only through a shell. These
  // arguments are plain words and relative paths, so a shell changes nothing.
  const result = spawnSync('npm', args, { cwd: root, env, stdio: 'inherit', shell: process.platform === 'win32' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
