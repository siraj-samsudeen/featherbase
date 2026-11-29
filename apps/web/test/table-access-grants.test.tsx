// SET-003, #1466: a Table's grants (roles × operations), section 1 of its Access
// page, reached from the list's Access entry. Gaps the merged web coverage report
// (ADR 0012) showed: no e2e spec opens this page. Assertions read the stored
// Permission rows back through the API, not just the ticked boxes.
import { tableSlug } from 'shared'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { test, expect, renderApp } from './pg-test'
import { grantRole } from 'server/test/fixtures'
import { openListMenu } from './list-menus'

const DT = 'Pm Depots'
const ENC = encodeURIComponent(DT)
const ROLE = 'Pm Depot Clerk'

type Perms = { roles: string[]; perms: { role: string; can_read: boolean; can_write: boolean }[] }

async function seed(admin: { post: (p: string, b: unknown) => Promise<unknown> }) {
  await admin.post('/api/table_def', { row_rule: { kind: 'all' }, name: DT, columns: [{ column_name: 'depot', column_type: 'Data' }] })
  await admin.post('/api/save_row', { table: 'Role', row: { row_id: ROLE } })
}

test('the list leads to the grants; a role is added, and ticking and saving stores the grant', async ({ admin }) => {
  const user = userEvent.setup()
  await seed(admin)
  await renderApp(`/featherbase/admin/table/${encodeURIComponent(tableSlug(decodeURIComponent(ENC)))}`, admin)
  await openListMenu('Table administration')
  await user.click(await screen.findByTestId('open-access', undefined, { timeout: 10_000 }))
  expect(await screen.findByRole('heading', { name: `Access to ${DT}` })).toBeInTheDocument()

  const save = screen.getByTestId('perm-save')
  expect(save).toBeDisabled()
  // #1466: only the roles that hold a grant are listed; another is added
  expect(screen.getByTestId('no-grants')).toBeInTheDocument()
  expect(screen.queryByTestId(`perm-${ROLE}-can_read`)).not.toBeInTheDocument()
  await user.selectOptions(screen.getByTestId('add-role'), ROLE)
  expect(screen.getByTestId(`perm-${ROLE}-can_read`)).not.toBeChecked()
  await user.click(screen.getByTestId(`perm-${ROLE}-can_read`))
  await user.click(screen.getByTestId(`perm-${ROLE}-can_write`))
  expect(save).toBeEnabled()
  await user.click(save)
  expect(await screen.findByTestId('perm-saved')).toHaveTextContent('Saved')
  expect(save).toBeDisabled()

  const stored = (await admin.get(`/api/permissions/${ENC}`)) as Perms
  expect(stored.perms.find((p) => p.role === ROLE)).toMatchObject({ can_read: true, can_write: true })

  // Reopening shows the stored grant, and changing it updates the same row.
  await user.click(screen.getByTestId(`perm-${ROLE}-can_write`))
  await user.click(screen.getByTestId('perm-save'))
  await waitFor(async () => {
    const again = (await admin.get(`/api/permissions/${ENC}`)) as Perms
    expect(again.perms.filter((p) => p.role === ROLE)).toEqual([expect.objectContaining({ can_read: true, can_write: false })])
  })
})

test('someone who is not a System Manager is told why instead of shown the grants', async ({ admin, createUser }) => {
  await seed(admin)
  // Person opens the Admin (#410); Table read resolves metadata but does not grant manager access.
  await grantRole(admin, { table: 'Person', role: ROLE, can_read: true })
  await grantRole(admin, { table: DT, role: ROLE, can_read: true })
  const clerk = await createUser({ roles: [ROLE] })
  await renderApp(`/featherbase/admin/table/${encodeURIComponent(tableSlug(decodeURIComponent(ENC)))}/access`, clerk)
  const error = await screen.findByTestId('perm-error')
  expect(error.textContent).toMatch(/System Manager/)
  expect(screen.queryByTestId('access-grants')).not.toBeInTheDocument()
  expect(screen.queryByTestId('access-rule')).not.toBeInTheDocument()
})
