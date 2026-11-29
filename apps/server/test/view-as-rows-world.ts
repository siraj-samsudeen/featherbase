// #1466: the example the View as made clear tests share. "Vendor Visits" holds 5 visits; Meena, who holds "Store
// Staff", reads (and may change) the 2 she wrote. Asha is a System Manager who may view as others; Priya is a View As
// Tester who reads none of the visits. Every name and row is made up.
import type { CreateUserFn, TestClient } from 'feather-testing-postgres'
import { expect } from 'vitest'
import { grantRole, makeTable, tableRef } from './fixtures'
import { TESTER, install, start } from './view-as-app'

export const VISITS = tableRef('Vendor Visits')
export const ROLE = 'Store Staff'

export async function visitsWorld(admin: TestClient, createUser: CreateUserFn) {
  await install(admin, createUser)
  await makeTable(admin, { name: VISITS.name, id_pattern: 'prompt', row_rule: { kind: 'own' }, columns: [{ column_name: 'note', label: 'Note', column_type: 'Data' }] })
  await grantRole(admin, { role: ROLE, table: VISITS.name, can_read: true, can_create: true, can_write: true })
  const meena = await createUser({ roles: ['Bar Reader', ROLE], fullName: 'Meena', email: 'meena@example.test' })
  const asha = await createUser({ roles: [TESTER, 'System Manager'], fullName: 'Asha', email: 'asha@example.test' })
  const priya = await createUser({ roles: [TESTER], fullName: 'Priya', email: 'priya@example.test' })
  for (const row_id of ['visit-1', 'visit-2']) await meena.post(VISITS.url, { row_id, note: 'secret-note' })
  for (const row_id of ['visit-3', 'visit-4', 'visit-5']) await admin.post(VISITS.url, { row_id, note: 'secret-note' })
  return { meena, asha, priya }
}

/** `tester` views as `person` from here on. */
export async function viewAs(tester: TestClient, person: TestClient) {
  expect((await start(tester, person.user)).status).toBe(200)
}
export const rowsUrl = (table = VISITS.name) => `/api/view_as/rows?table=${encodeURIComponent(table)}`
export const checkUrl = (table = VISITS.name) => `/api/view_as/check?table=${encodeURIComponent(table)}`
