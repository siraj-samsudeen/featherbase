// The instance settings file JeyaRama's Dash instance ships (instances/dash/instance-settings.json),
// applied by the platform's own code. These lived among the platform's instance-settings and
// first-sign-in tests; they are about this client's file, so they live and leave with it (#1570).
import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, vi } from 'vitest'
import { test } from '../../../../apps/server/test/pg-test'
import { sql } from '../../../../apps/server/src/db'
import type { AppError } from '../../../../apps/server/src/errors'
import { applyInstanceSettings } from '../../../../apps/server/src/instance-settings'
import { getSignInMethod } from '../../../../apps/server/src/identities'

afterEach(() => vi.unstubAllEnvs())

// #1278: every section of the Feather Dash file must apply on the server it is
// for. A hosted one has no mock provider, so a sign-in method left on needs its
// client id; dev runs without the Microsoft secret, so it must leave Microsoft off.
describe('each section of the Feather Dash file applies its sign-in methods', () => {
  const file = JSON.parse(readFileSync(new URL('../../instances/dash/instance-settings.json', import.meta.url), 'utf8'))
  const server: Record<string, string> = { local: 'development', dev: 'dev', staging: 'staging', prod: 'production' }
  const onlySignIn = (section: string) => ({
    settings: { 'Sign In Method': file.settings['Sign In Method'] },
    environments: { [section]: { settings: { 'Sign In Method': file.environments[section].settings['Sign In Method'] ?? [] } } },
  })

  test('every section names its server', () => {
    expect(Object.keys(file.environments)).toEqual(Object.keys(server))
  })

  test.each(Object.keys(server))('%s', async (section) => {
    vi.stubEnv('ALLOW_MOCK_OAUTH', section === 'local' ? '1' : '')
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'a-google-secret')
    vi.stubEnv('MICROSOFT_CLIENT_SECRET', 'a-microsoft-secret')
    const options = { by: 'Administrator', environment: section, serverEnvironment: server[section], dryRun: true }
    await applyInstanceSettings(onlySignIn(section), options)
    // Which secrets it needs: without the Microsoft one, only dev and local still apply.
    vi.stubEnv('MICROSOFT_CLIENT_SECRET', '')
    const withoutMicrosoft = await applyInstanceSettings(onlySignIn(section), options).then(() => null, (err: AppError) => Object.keys(err.fields ?? {}))
    expect(withoutMicrosoft).toEqual(['dev', 'local'].includes(section) ? null : ['MICROSOFT_CLIENT_SECRET'])
  })
})

test('the Feather Dash file applies: its warehouse reads gold and marts with the one token', async () => {
  const file = JSON.parse(readFileSync(new URL('../../instances/dash/instance-settings.json', import.meta.url), 'utf8'))
  const [warehouse] = file.settings['Data Source']
  expect(warehouse).toEqual({ row_id: 'motherduck', engine: 'motherduck', default_schema: 'gold.main', databases: [{ name: 'gold' }, { name: 'marts' }] })
  await applyInstanceSettings({ settings: { 'Data Source': [warehouse] } }, { by: 'Administrator' })
  expect((await sql`select engine from data_source where row_id = 'motherduck'`)[0].engine).toBe('motherduck')
})

// #1061: the owner turned StyleHR sign-in on in the instance file.
test('the instance file ships the method on, needing no variable', async () => {
  const file = JSON.parse(readFileSync(new URL('../../instances/dash/instance-settings.json', import.meta.url), 'utf8')) as {
    settings: { 'Sign In Method': { row_id: string }[] }
    environments: Record<string, { settings: { 'Sign In Method'?: { row_id: string }[] } }>
  }
  const stylehr = file.settings['Sign In Method'].find((m) => m.row_id === 'stylehr')
  expect(stylehr).toMatchObject({ kind: 'delegated_password', enabled: true, new_person: 'create_if_on_roster', settings: { provider_record_key: 'employee_id' } })
  // #1104: staff type StyleHR's own code; employee_code carries a region prefix.
  expect(stylehr).toMatchObject({ settings: { roster: { sign_in_id_column: 'employee_code_stylehr', identifiers: { 'stylehr-employee-code': 'employee_code_stylehr' } } } })
  for (const section of Object.values(file.environments))
    expect((section.settings['Sign In Method'] ?? []).some((m) => m.row_id === 'stylehr')).toBe(false)
  await applyInstanceSettings({ settings: { 'Sign In Method': [stylehr!] } }, { by: 'Administrator' })
  const [row] = await sql`select enabled, new_person from sign_in_method where row_id = 'stylehr'`
  expect(row).toEqual({ enabled: true, new_person: 'create_if_on_roster' })
  expect((await getSignInMethod('stylehr'))?.settings).toMatchObject({ roster: { table: 'Employee', provider_record_key: 'employee_id' } })
})
