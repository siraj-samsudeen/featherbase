// The platform's own loader is the judge of the manifest: this runs
// featherbase's boot discovery loading (unshippedApps, which the release guard
// shares) over the app folder, exactly as the image ships it (package.json,
// featherbase.json, dist/server.mjs, dist/client/index.html).
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { artifactDigest, unshippedApps } from '@featherbase/app-test-kit'
import { APP_DIR, VERSION } from './helpers'

describe('the featherbase manifest', () => {
  it('is accepted by the platform\'s app loader', async () => {
    const { name } = JSON.parse(readFileSync(resolve(APP_DIR, 'featherbase.json'), 'utf8'))
    expect(name).toBe('dash')
    const installed = { name, package_version: VERSION, artifact_digest: await artifactDigest(APP_DIR) }
    expect(await unshippedApps([installed], [APP_DIR])).toEqual([])
  }, 60_000)
})
