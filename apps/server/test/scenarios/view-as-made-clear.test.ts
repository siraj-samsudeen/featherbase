// view-as (#1466, View as made clear), what the server answers: how many of a Table's rows the person viewed reads,
// who is told the total and who is led to the check. The screens' scenarios are in
// apps/web/test/scenarios/view-as-made-clear.test.tsx. One example runs through them (../view-as-rows-world.ts).
import type { TestClient } from 'feather-testing-postgres'
import { describe, expect } from 'vitest'
import { test } from '../pg-test'
import { scenarioFor } from '../scenario'
import { expectRefused } from '../fixtures'
import type { ViewAsRows } from '../../src/view-as-rows'
import { VISITS, checkUrl, rowsUrl, viewAs, visitsWorld } from '../view-as-rows-world'

const scenario = scenarioFor(test, 'view-as')
const listed = async (client: TestClient) => (await client.get<{ total: number }>(VISITS.listUrl({ limit_page_length: 1 }))).total

describe('view-as: made clear', () => {
  scenario('The count is what the person\'s own list holds', async ({ admin, createUser }, step) => {
    let world!: Awaited<ReturnType<typeof visitsWorld>>
    let answer!: ViewAsRows
    await step('a table "Vendor Visits" with 5 visits, of which "Meena" reads the 2 she wrote', async () => { world = await visitsWorld(admin, createUser) })
    await step('"Asha", a System Manager who may view as others, views as "Meena"', () => viewAs(world.asha, world.meena))
    await step('"Asha" asks how many rows of "Vendor Visits" the person viewed reads', async () => { answer = await world.asha.get<ViewAsRows>(rowsUrl()) })
    await step('the answer is 2 of 5 rows', () => expect(answer).toEqual({ reads: 2, total: 5, why: true }))
    await step('"Meena"\'s own list of "Vendor Visits" holds 2 rows', async () => {
      expect(await listed(world.meena)).toBe(2)
      // and so does the list Asha is shown while viewing as her
      expect(await listed(world.asha)).toBe(2)
    })
    await step('the answer holds no visit', () => {
      for (const secret of ['secret-note', 'visit-1', 'visit-3']) expect(JSON.stringify(answer)).not.toContain(secret)
    })
  })

  scenario('A tester who may not know the total is not told it', async ({ admin, createUser }, step) => {
    let world!: Awaited<ReturnType<typeof visitsWorld>>
    let answer!: ViewAsRows
    await step('a table "Vendor Visits" with 5 visits, of which "Meena" reads the 2 she wrote', async () => { world = await visitsWorld(admin, createUser) })
    await step('"Priya", a View As Tester who reads none of "Vendor Visits", views as "Meena"', () => viewAs(world.priya, world.meena))
    await step('"Priya" asks how many rows of "Vendor Visits" the person viewed reads', async () => { answer = await world.priya.get<ViewAsRows>(rowsUrl()) })
    await step('the answer is 2 rows, with no total', () => expect(answer).toMatchObject({ reads: 2, total: null }))
    await step('"Priya" is not led to the check, and is refused it', async () => {
      expect(answer.why).toBe(false)
      await expectRefused(world.priya.get(checkUrl()), 403, 'System Manager')
    })
  })
})
