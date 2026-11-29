// SET-003, #1466: a Table's grants on its Access page open showing the grants
// already stored, and a save the server refuses, or the network drops, says why;
// so do grants the network drops. Gaps the merged web coverage report
// (ADR 0012) showed: table-access-grants.test.tsx always opens with no grants.
import { tableSlug } from 'shared'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { vi } from 'vitest'
import { test, expect, renderApp } from './pg-test'
import { grantRole } from 'server/test/fixtures'
import type { TestClient } from 'feather-testing-postgres'

const DT = 'Pms Depots'
const ENC = encodeURIComponent(DT)
const ROLE = 'Pms Depot Clerk'

async function seed(admin: TestClient) {
  await admin.post('/api/table_def', { row_rule: { kind: 'all' }, name: DT, columns: [{ column_name: 'depot', column_type: 'Data' }] })
  await admin.post('/api/save_row', { table: 'Role', row: { row_id: ROLE } })
  await grantRole(admin, { table: DT, role: ROLE, can_read: true })
}

test('a stored grant shows ticked when the matrix opens', async ({ admin }) => {
  await seed(admin)
  await renderApp(`/featherbase/admin/table/${encodeURIComponent(tableSlug(decodeURIComponent(ENC)))}/access`, admin)
  expect(await screen.findByTestId(`perm-${ROLE}-can_read`, {}, { timeout: 8000 })).toBeChecked()
  expect(screen.getByTestId(`perm-${ROLE}-can_write`)).not.toBeChecked()
})

test('granting a role deleted meanwhile is refused, with the reason', async ({ admin }) => {
  const user = userEvent.setup()
  await seed(admin)
  await admin.post('/api/save_row', { table: 'Role', row: { row_id: 'Pms Temp Role' } })
  await renderApp(`/featherbase/admin/table/${encodeURIComponent(tableSlug(decodeURIComponent(ENC)))}/access`, admin)
  // #1466: a role with no grant yet is added to the list first
  await user.selectOptions(await screen.findByTestId('add-role', {}, { timeout: 8000 }), 'Pms Temp Role')
  await user.click(screen.getByTestId('perm-Pms Temp Role-can_read'))
  await admin.delete(`/api/table/Role/${encodeURIComponent('Pms Temp Role')}`)
  await user.click(screen.getByTestId('perm-save'))
  expect(await screen.findByTestId('perm-save-error')).toHaveTextContent('Invalid links for Permission')
  const stored = (await admin.get(`/api/permissions/${ENC}`)) as { perms: { role: string }[] }
  expect(stored.perms.map((p) => p.role)).not.toContain('Pms Temp Role')
})

/** Requests to the Table's permissions are lost, as offline. */
function dropPermissions(method?: string) {
  const bridge = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
    String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).startsWith(`/api/permissions/${ENC}`) &&
    (!method || init?.method === method)
      ? Promise.reject(new TypeError('Failed to fetch'))
      : bridge(input, init))
}

test('a matrix the network drops says the permissions cannot be loaded', async ({ admin }) => {
  await seed(admin)
  dropPermissions()
  await renderApp(`/featherbase/admin/table/${encodeURIComponent(tableSlug(decodeURIComponent(ENC)))}/access`, admin)
  expect(await screen.findByTestId('perm-error', {}, { timeout: 8000 })).toHaveTextContent('Cannot load permissions')
})

test('a save the network drops says it failed to save', async ({ admin }) => {
  const user = userEvent.setup()
  await seed(admin)
  await renderApp(`/featherbase/admin/table/${encodeURIComponent(tableSlug(decodeURIComponent(ENC)))}/access`, admin)
  await user.click(await screen.findByTestId(`perm-${ROLE}-can_write`, {}, { timeout: 8000 }))
  // #1466: Save is one request, the Table's access as a whole
  const bridge = globalThis.fetch
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
    init?.method === 'PUT' && String(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url) === `/api/table_def/${ENC}/access`
      ? Promise.reject(new TypeError('Failed to fetch'))
      : bridge(input, init))
  await user.click(screen.getByTestId('perm-save'))
  expect(await screen.findByTestId('perm-save-error')).toHaveTextContent('Failed to save')
})
