// #1173: a System Manager acts on a waiting request from a drawer beside the
// Waiting for access list: approve with roles, decline with a reason, or
// dismiss. Made-up people only.
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { resolve } from 'node:path'
import { sql } from 'server/src/db'
import { discoverPackages } from 'server/src/runtime-packages'
import { requestAccess } from 'server/src/waiting-for-access'
import { test, expect, renderApp } from './pg-test'

async function waitingPerson(name: string, email: string, roles: string[] = [], app = 'featherbase') {
  const { saveDoc } = await import('server/src/document')
  for (const role of roles) {
    const [have] = await sql`select 1 from role where row_id = ${role}`
    if (!have) await saveDoc('Role', { row_id: role }, 'Administrator')
  }
  const id = String((await saveDoc('Person', { full_name: name, email, enabled: true, roles: roles.map((role) => ({ role })) }, 'Administrator', 'insert')).row_id)
  await requestAccess(id, app)
  return id
}

async function openDrawer(name: string) {
  const page = await screen.findByTestId('waiting-for-access')
  await waitFor(() => expect(page).toHaveTextContent(name))
  // The name opens the drawer, in place of the row's own page.
  await userEvent.click(within(page).getByRole('link', { name }))
  const drawer = await screen.findByTestId('access-request-drawer')
  await waitFor(() => expect(within(drawer).getByTestId('request-roles')).toBeInTheDocument())
  return drawer
}

test('a click on a line opens the drawer with who it is, what they asked for and the roles; the list stays', async ({ admin }) => {
  await waitingPerson('Asha Made-up', 'asha.made-up@staff.example.com', ['Tasker Member'])
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const drawer = await openDrawer('Asha Made-up')
  expect(within(drawer).getByRole('heading', { level: 2 })).toHaveTextContent('Asha Made-up')
  expect(within(drawer).getByTestId('request-who')).toHaveTextContent('asha.made-up@staff.example.com')
  expect(within(drawer).getByTestId('request-asked')).toHaveTextContent(/Asked for Featherbase on \d{2}-[A-Z][a-z]{2}-\d{4}/)
  // What they hold reads as Already has, not as a box to tick again.
  expect(within(drawer).getByTestId('request-has')).toHaveTextContent('Tasker Member')
  expect(within(drawer).queryByRole('checkbox', { name: /Tasker Member/ })).not.toBeInTheDocument()
  expect(within(drawer).queryByRole('checkbox', { name: /^All$/ })).not.toBeInTheDocument()
  expect(within(drawer).getByTestId('request-approve')).toBeDisabled()
  expect(screen.getByTestId('list-view')).toBeInTheDocument()
  await userEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByTestId('access-request-drawer')).not.toBeInTheDocument())
})

test('a click on the line beside the name opens the drawer too, and a role everyone has reads so', async ({ admin }) => {
  await sql`insert into role (row_id, created_by, updated_by) values ('Dash Reader', 'Administrator', 'Administrator') on conflict do nothing`
  await admin.post('/api/save_row', { table: 'System Settings', row: { everyone_roles: 'Dash Reader' } })
  await waitingPerson('Nila Made-up', 'nila.made-up@staff.example.com')
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const page = await screen.findByTestId('waiting-for-access')
  await waitFor(() => expect(page).toHaveTextContent('Nila Made-up'))
  await userEvent.click(within(page).getByText('nila.made-up@staff.example.com'))
  const drawer = await screen.findByTestId('access-request-drawer')
  await waitFor(() => expect(within(drawer).getByTestId('request-has')).toHaveTextContent('Dash Reader · everyone has it'))
  expect(within(drawer).queryByRole('checkbox', { name: /Dash Reader/ })).not.toBeInTheDocument()
})

test('approving with System Manager warns, asks to confirm, then gives it and the request leaves the list', async ({ admin }) => {
  const id = await waitingPerson('Ravi Made-up', 'ravi.made-up@staff.example.com')
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const drawer = await openDrawer('Ravi Made-up')
  await userEvent.click(within(drawer).getByRole('checkbox', { name: /System Manager/ }))
  expect(within(drawer).getByTestId('full-admin-warning')).toHaveTextContent('Gives full admin access')
  // The footer names what Approve gives before it is pressed.
  expect(within(drawer).getByTestId('request-picked')).toHaveTextContent('Approve gives')
  expect(within(drawer).getByTestId('request-picked')).toHaveTextContent('System Manager')
  await userEvent.click(within(drawer).getByTestId('request-approve'))
  expect(within(drawer).getByTestId('full-admin-confirm')).toBeInTheDocument()
  expect(await sql`select 1 from has_role where parent = ${id}`).toHaveLength(0)
  await userEvent.click(within(drawer).getByRole('button', { name: 'Confirm and approve' }))
  expect(await screen.findByTestId('waiting-done')).toHaveTextContent('Access given to Ravi Made-up: System Manager')
  expect(screen.queryByTestId('access-request-drawer')).not.toBeInTheDocument()
  expect(await screen.findByTestId('waiting-empty')).toBeInTheDocument()
  expect((await sql`select role from has_role where parent = ${id}`).map((r) => r.role)).toEqual(['System Manager'])
  // The Approved tab keeps who was given what, and by whom.
  await userEvent.click(screen.getByRole('button', { name: 'Approved' }))
  const page = screen.getByTestId('waiting-for-access')
  await waitFor(() => expect(page).toHaveTextContent('Ravi Made-up'))
  expect(page).toHaveTextContent('System Manager')
  expect(page).toHaveTextContent('Approved access')
})

test('a role that does not open what they asked for is given, and the drawer says so', async ({ admin }) => {
  await waitingPerson('Meena Made-up', 'meena.made-up@staff.example.com')
  await sql`insert into role (row_id, created_by, updated_by) values ('Master Data Editor', 'Administrator', 'Administrator') on conflict do nothing`
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const drawer = await openDrawer('Meena Made-up')
  await userEvent.click(within(drawer).getByRole('checkbox', { name: /Master Data Editor/ }))
  await userEvent.click(within(drawer).getByTestId('request-approve'))
  expect(await within(drawer).findByTestId('request-partly')).toHaveTextContent("Given: Master Data Editor. Given, but this doesn't open Featherbase yet.")
  await waitFor(() => expect(within(drawer).getByTestId('request-has')).toHaveTextContent('Master Data Editor'))
  expect(within(drawer).queryByRole('checkbox', { name: /Master Data Editor/ })).not.toBeInTheDocument()
})

test('declining needs a reason, then the request moves to the Declined view with it', async ({ admin }) => {
  await waitingPerson('Kiran Made-up', 'kiran.made-up@staff.example.com')
  const app = await renderApp('/featherbase/admin/waiting-for-access', admin)
  const drawer = await openDrawer('Kiran Made-up')
  await userEvent.click(within(drawer).getByTestId('request-decline'))
  expect(within(drawer).getByTestId('decline-confirm')).toBeDisabled()
  await userEvent.type(within(drawer).getByTestId('decline-reason'), 'Not in head office')
  await userEvent.click(within(drawer).getByTestId('decline-confirm'))
  expect(await screen.findByTestId('waiting-done')).toHaveTextContent("Declined Kiran Made-up's request")
  expect(await screen.findByTestId('waiting-empty')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Declined' }))
  const page = screen.getByTestId('waiting-for-access')
  // The declined row with its reason (the Click To Narrow panel names the person before the rows load).
  await waitFor(() => expect(page).toHaveTextContent('Not in head office'))
  expect(page).toHaveTextContent('Kiran Made-up')
  expect((app.router.state as { location: { search: { view?: string } } }).location.search.view).toBe('declined')
  const again = await openDrawer('Kiran Made-up')
  expect(within(again).getByTestId('request-declined')).toHaveTextContent('Not in head office')
  expect(within(again).queryByTestId('request-decline')).not.toBeInTheDocument()
})

test('dismissing removes the request', async ({ admin }) => {
  const id = await waitingPerson('Leela Made-up', 'leela.made-up@staff.example.com')
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const drawer = await openDrawer('Leela Made-up')
  await userEvent.click(within(drawer).getByTestId('request-dismiss'))
  expect(await sql`select 1 from access_request where person = ${id}`).toHaveLength(1)
  await userEvent.click(within(drawer).getByTestId('dismiss-confirm'))
  expect(await screen.findByTestId('waiting-done')).toHaveTextContent("Dismissed Leela Made-up's request")
  expect(await screen.findByTestId('waiting-empty')).toBeInTheDocument()
  expect(await sql`select 1 from access_request where person = ${id}`).toHaveLength(0)
})

test('someone declined is told so, without the reason', async ({ admin, createUser }) => {
  const priya = await createUser({ email: 'priya.declined@example.com', fullName: 'Priya Declined', roles: [] })
  await requestAccess(priya.user!, 'featherbase')
  const [row] = await sql`select row_id from access_request where person = ${priya.user!}`
  await admin.post(`/api/access_request/${row.row_id}/decline`, { reason: 'Secret reason' })
  await renderApp('/featherbase/admin', priya)
  const page = await screen.findByTestId('no-access')
  await waitFor(() => expect(page).toHaveTextContent('An admin declined your request. Ask your manager if you need it.'))
  expect(page).not.toHaveTextContent('Secret reason')
})

// Main's CI after the 16-Nov train: an app's own section, how they sign in, and each action failing.
test("an app's own section: what it says about them, its choices, one given and one refused", async ({ admin }) => {
  expect(await discoverPackages([resolve('../..', 'test-apps/grant-proof')])).toEqual([])
  await admin.post('/api/install_app', { name: 'grantproof' })
  const id = await waitingPerson('Gita Made-up', 'gita.made-up@staff.example.com', [], 'grantproof')
  await sql`insert into sign_in_method (row_id, kind, label, enabled) values ('stylehr-made-up', 'delegated', 'StyleHR', true) on conflict do nothing`
  await sql`insert into sign_in_identity (id, person_id, method, subject, sign_in_name, linked_by) values ('sid-gita', ${id}, 'stylehr-made-up', 'sub-gita', 'EMP0777', 'Administrator')`
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const drawer = await openDrawer('Gita Made-up')
  const who = within(drawer).getByTestId('request-who')
  await waitFor(() => expect(who).toHaveTextContent('StyleHR · EMP0777'))
  expect(who).toHaveTextContent('JobTester')
  const gifts = within(drawer).getByTestId('request-app-grantproof')
  await userEvent.click(within(gifts).getByRole('checkbox', { name: /Books/ }))
  await userEvent.click(within(gifts).getByRole('checkbox', { name: /Refused one/ }))
  await userEvent.click(within(gifts).getByRole('checkbox', { name: /Apples/ }))
  await userEvent.click(within(gifts).getByRole('checkbox', { name: /Apples/ }))
  // Gita can't open the app yet, so its opener role comes with what is picked, named before Approve.
  expect(within(drawer).getByTestId('comes-with')).toHaveTextContent('Gift Reader · needed to open it')
  await userEvent.click(within(drawer).getByTestId('request-approve'))
  // Now they can open it, the request has gone: the page says what was given and what was refused.
  expect(await screen.findByTestId('waiting-done')).toHaveTextContent('Access given to Gita Made-up: Gift Reader, Gifts: Gift Books. Not given: Gifts: Gift Refused one (Not this one)')
  expect(screen.queryByTestId('access-request-drawer')).not.toBeInTheDocument()
})

test('each action says so when the request has gone meanwhile, and Cancel backs out of decline and dismiss', async ({ admin }) => {
  const id = await waitingPerson('Hari Made-up', 'hari.made-up@staff.example.com')
  await sql`insert into role (row_id, created_by, updated_by) values ('Master Data Editor', 'Administrator', 'Administrator') on conflict do nothing`
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const drawer = await openDrawer('Hari Made-up')
  await userEvent.click(within(drawer).getByTestId('request-decline'))
  await userEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }))
  expect(within(drawer).queryByTestId('decline-form')).not.toBeInTheDocument()
  await userEvent.click(within(drawer).getByTestId('request-dismiss'))
  await userEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }))
  expect(within(drawer).queryByTestId('dismiss-confirm-row')).not.toBeInTheDocument()
  await sql`delete from access_request where person = ${id}`
  await userEvent.click(within(drawer).getByRole('checkbox', { name: /Master Data Editor/ }))
  await userEvent.click(within(drawer).getByTestId('request-approve'))
  expect(await within(drawer).findByTestId('request-problem')).toHaveTextContent('That request is no longer waiting')
  await userEvent.click(within(drawer).getByTestId('request-decline'))
  await userEvent.type(within(drawer).getByTestId('decline-reason'), 'Too late')
  await userEvent.click(within(drawer).getByTestId('decline-confirm'))
  await waitFor(() => expect(within(drawer).getByTestId('request-problem')).toHaveTextContent('That request is no longer waiting'))
  await userEvent.click(within(drawer).getByRole('button', { name: 'Cancel' }))
  await userEvent.click(within(drawer).getByTestId('request-dismiss'))
  await userEvent.click(within(drawer).getByTestId('dismiss-confirm'))
  await waitFor(() => expect(within(drawer).getByTestId('request-problem')).toHaveTextContent('That request is no longer waiting'))
  expect(screen.queryByTestId('waiting-done')).not.toBeInTheDocument()
})

test('a click on the name with a modifier key leaves the drawer closed, for the browser to handle', async ({ admin }) => {
  await waitingPerson('Isha Made-up', 'isha.made-up@staff.example.com')
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const page = await screen.findByTestId('waiting-for-access')
  await waitFor(() => expect(page).toHaveTextContent('Isha Made-up'))
  const user = userEvent.setup()
  await user.keyboard('{Control>}')
  await user.click(within(page).getByRole('link', { name: 'Isha Made-up' }))
  await user.keyboard('{/Control}')
  expect(screen.queryByTestId('access-request-drawer')).not.toBeInTheDocument()
})

test('a link to one request opens it straight away', async ({ admin }) => {
  await waitingPerson('Uma Made-up', 'uma.made-up@staff.example.com')
  const [row] = await sql`select r.row_id from access_request r join person p on p.row_id = r.person where p.email = 'uma.made-up@staff.example.com'`
  const filters = encodeURIComponent(JSON.stringify(JSON.stringify([['row_id', 'in', [String(row.row_id)]]])))
  await renderApp(`/featherbase/admin/waiting-for-access?filters=${filters}`, admin)
  const drawer = await screen.findByTestId('access-request-drawer')
  await waitFor(() => expect(within(drawer).getByRole('heading', { level: 2 })).toHaveTextContent('Uma Made-up'))
  // Just the request: no list beside it. Close goes back to everyone waiting.
  expect(screen.queryByTestId('list-view')).not.toBeInTheDocument()
  await userEvent.click(within(drawer).getByRole('button', { name: 'Close' }))
  expect(await screen.findByTestId('list-view')).toBeInTheDocument()
  expect(screen.queryByTestId('access-request-drawer')).not.toBeInTheDocument()
})

test("the drawer's pickers: suggested roles first, the rest found by search, gifts searched, and what is picked taken off in the footer", async ({ admin }) => {
  expect(await discoverPackages([resolve('../..', 'test-apps/grant-proof')])).toEqual([])
  await admin.post('/api/install_app', { name: 'grantproof' })
  const pin = { 'content-type': 'application/json', 'X-Featherbase-App-Version': 'grantproof@1.0.0' }
  const gift = (person: string, name: string) => admin.fetch('/api/save_row', { method: 'POST', headers: pin, body: JSON.stringify({ table: 'grantproof.gift', row: { person, gift: name } }) })
  const { saveDoc } = await import('server/src/document')
  const peer = async (email: string, roles: string[]) => {
    for (const role of roles) await sql`insert into role (row_id, created_by, updated_by) values (${role}, 'Administrator', 'Administrator') on conflict do nothing`
    const id = String((await saveDoc('Person', { full_name: email, email, enabled: true, roles: roles.map((role) => ({ role })) }, 'Administrator', 'insert')).row_id)
    await gift(id, 'peer')
  }
  await peer('peer-one@staff.example.com', ['Shelf Lead', 'Till Lead'])
  await peer('peer-two@staff.example.com', ['Shelf Lead'])
  for (let i = 1; i <= 9; i++) await sql`insert into role (row_id, created_by, updated_by) values (${`Made-up Role ${i}`}, 'Administrator', 'Administrator') on conflict do nothing`
  const id = await waitingPerson('Lata Made-up', 'lata.made-up@staff.example.com')
  await gift(id, 'a')
  await gift(id, 'many')
  await renderApp('/featherbase/admin/waiting-for-access', admin)
  const drawer = await openDrawer('Lata Made-up')

  // What the app gave already is under Already has, not offered again.
  await waitFor(() => expect(within(drawer).getByTestId('request-has')).toHaveTextContent('Apples'))
  // Their peers' roles come first, most held first, each saying how many hold it.
  const suggested = within(drawer).getByTestId('roles-suggested')
  expect(within(suggested).getAllByRole('checkbox').map((box) => box.closest('label')!.textContent)).toEqual([
    'Shelf Lead2 others in this job hold it', 'Till Lead1 other in this job holds it'])
  // The rest are behind a button, and found by a search once shown.
  await userEvent.click(within(drawer).getByTestId('roles-show-all'))
  await userEvent.type(within(drawer).getByRole('searchbox', { name: 'Find a role' }), 'Made-up Role 3')
  expect(within(drawer).getByRole('checkbox', { name: /Made-up Role 3/ })).toBeInTheDocument()
  expect(within(drawer).queryByRole('checkbox', { name: /Made-up Role 4/ })).not.toBeInTheDocument()
  // A long list of gifts is searched the same way.
  const gifts = within(drawer).getByTestId('request-app-grantproof')
  await userEvent.type(within(gifts).getByRole('searchbox', { name: 'Find in Gifts' }), 'More 7')
  expect(within(gifts).getAllByRole('checkbox').map((box) => box.closest('label')!.textContent)).toEqual(['More 7'])
  await userEvent.clear(within(gifts).getByRole('searchbox', { name: 'Find in Gifts' }))

  // Picked, then taken off again from the footer.
  await userEvent.click(within(suggested).getByRole('checkbox', { name: /Shelf Lead/ }))
  await userEvent.click(within(gifts).getByRole('checkbox', { name: /Books/ }))
  const picked = within(drawer).getByTestId('request-picked')
  await userEvent.click(within(picked).getByRole('button', { name: /Shelf Lead/ }))
  await userEvent.click(within(picked).getByRole('button', { name: /Books/ }))
  expect(picked).toHaveTextContent('Pick a role or a report above to approve.')
  expect(within(suggested).getByRole('checkbox', { name: /Shelf Lead/ })).not.toBeChecked()

  // A refused gift, and Featherbase still closed to them: the drawer stays and says both.
  await userEvent.click(within(gifts).getByRole('checkbox', { name: /Refused one/ }))
  await userEvent.click(within(drawer).getByTestId('request-approve'))
  expect(await within(drawer).findByTestId('request-partly')).toHaveTextContent(
    "Given: Gift Reader. Gifts: Gift Refused one: Not this one. Given, but this doesn't open Featherbase yet.")
})

test('a link naming one request by = opens it, and approving there goes back to everyone waiting with what was given', async ({ admin }) => {
  await waitingPerson('Vani Made-up', 'vani.made-up@staff.example.com')
  const [row] = await sql`select r.row_id from access_request r join person p on p.row_id = r.person where p.email = 'vani.made-up@staff.example.com'`
  const filters = encodeURIComponent(JSON.stringify(JSON.stringify([['row_id', '=', String(row.row_id)]])))
  await renderApp(`/featherbase/admin/waiting-for-access?filters=${filters}`, admin)
  const drawer = await screen.findByTestId('access-request-drawer')
  await waitFor(() => expect(within(drawer).getByTestId('request-roles')).toBeInTheDocument())
  await userEvent.click(within(drawer).getByRole('checkbox', { name: /System Manager/ }))
  await userEvent.click(within(drawer).getByTestId('request-approve'))
  await userEvent.click(within(drawer).getByRole('button', { name: 'Confirm and approve' }))
  expect(await screen.findByTestId('waiting-done')).toHaveTextContent('Access given to Vani Made-up: System Manager')
  expect(await screen.findByTestId('list-view')).toBeInTheDocument()
})

test('only a filter naming exactly one request by its id opens it on its own', async () => {
  const { oneRequest } = await import('../src/pages/WaitingForAccess')
  expect(oneRequest([['row_id', '=', 'r1']])).toBe('r1')
  expect(oneRequest([['row_id', 'in', ['r1']]])).toBe('r1')
  expect(oneRequest([['row_id', 'in', ['r1', 'r2']]])).toBeNull()
  expect(oneRequest([['person', '=', 'r1']])).toBeNull()
  expect(oneRequest([['row_id', '=', 'r1'], ['app', '=', 'x']])).toBeNull()
})
