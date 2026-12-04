// #1523: an app's action works with another app's Table it declares, as the
// person acting: that person's permissions decide, and the row's history
// names them, as for any other change.
import { resolve } from 'node:path'
import { describe, expect } from 'vitest'
import { test } from './pg-test'
import { scenarioFor } from './scenario'
import { sql } from '../src/db'
import { discoverPackages } from '../src/runtime-packages'
import { callerDocuments } from '../src/runtime-actions'
import { baseTablesReader } from '../src/change-proposals'
import { grantRole } from './fixtures'
import type { TestClient } from 'feather-testing-postgres'

const scenario = scenarioFor(test, 'transactional-runtime-actions')

// The test app "other" owns other.task; "borrower" is another app whose action declares it.
async function otherWithTask(admin: TestClient) {
  expect(await discoverPackages([resolve('../..', 'test-apps/other')])).toEqual([])
  await admin.post('/api/install_app', { name: 'other' })
  return admin.post<{ row_id: string; updated_at: string }>('/api/save_row', { table: 'other.task', row: { row_id: 'task-1', quantity: 3 } })
}

async function changeQuantity(person: string, task: { row_id: string; updated_at: string }) {
  const access = callerDocuments('borrower', ['other.task'], person)
  try { await access.documents.update('other.task', { row_id: task.row_id, updated_at: task.updated_at, quantity: 5 }) }
  finally { await access.close() }
}

describe("an action works with another app's Table as the person acting", () => {
  scenario("An action changes a task in another app's table", async ({ admin, createUser }, step) => {
    let task!: { row_id: string; updated_at: string }
    let person!: string
    await step('an app with a Task table, and a person who may edit tasks', async () => {
      task = await otherWithTask(admin)
      await grantRole(admin, { role: 'Task Editor', table: 'other.task', can_read: true, can_write: true })
      person = (await createUser({ roles: ['Task Editor'] })).user!
    })
    await step("an action of another app, which declares Task, changes a task's quantity for that person", () => changeQuantity(person, task))
    await step('the task has the new quantity, with that person as who changed it', async () => {
      expect(await sql`select quantity, updated_by from other.task where row_id = 'task-1'`).toEqual([{ quantity: 5, updated_by: person }])
    })
  })

  scenario('A person who may only read tasks is refused', async ({ admin, createUser }, step) => {
    let task!: { row_id: string; updated_at: string }
    let person!: string
    await step('an app with a Task table, and a person who may only read tasks', async () => {
      task = await otherWithTask(admin)
      person = (await createUser({ roles: [] })).user!
    })
    let refused: unknown
    await step("an action of another app, which declares Task, changes a task's quantity for that person", async () => {
      refused = await changeQuantity(person, task).then(() => null, (error: unknown) => error)
    })
    await step('the change is refused and the task keeps its quantity', async () => {
      expect(refused).toMatchObject({ type: 'PermissionError' })
      expect(await sql`select quantity from other.task where row_id = 'task-1'`).toEqual([{ quantity: 3 }])
    })
  })
})

// #1523: a base Table an administrator links may be another app's; the app reads it as itself, declared columns only.
test("a linked base Table may be another app's", async ({ admin }) => {
  await otherWithTask(admin)
  const reader = baseTablesReader('borrower', { read: { 'other.task': ['quantity'] }, propose: {} } as never, ['other.task'])
  try {
    expect(await reader.helper.available('other.task')).toBe(true)
    expect(await reader.helper.list('other.task', { fields: ['quantity'] })).toEqual([expect.objectContaining({ quantity: 3 })])
  } finally { await reader.close() }
})
