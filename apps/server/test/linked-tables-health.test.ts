// #1566: instance health warns when an app cannot read a Table it links:
// one taken over, reshaped or removed since it was linked.
import { describe, expect } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { test } from './pg-test'
import { scenarioFor } from './scenario'
import { sql } from '../src/db'
import { tableDefSchema, updateTable, type TableDef } from '../src/table-engine'
import { placementReadByProposalproof } from './placement-reader'

const scenario = scenarioFor(test, 'instance-health')

describe('instance health: every Table an app links can be read by it', () => {
  type Check = { key: string; ok: boolean; title: string; message: string; severity: string }
  const linkedCheck = async (admin: TestClient) =>
    (await admin.get<{ checks: Check[] }>('/api/instance-health')).checks.find((c) => c.key === 'linked-tables-readable:proposalproof')

  /** Placement's columns changed as the Admin changes them. */
  async function setPlacementColumns(change: (columns: TableDef['columns']) => TableDef['columns'], remove: string[] = []) {
    const [table] = await sql`select * from table_def where name = 'Placement'`
    const columns = await sql`select * from column_def where parent = 'Placement' order by position`
    const current = tableDefSchema.parse({ ...table, access_policy: table.access_policy ?? undefined, columns })
    await updateTable('Placement', { ...current, columns: change(current.columns) }, { remove_columns: remove })
  }

  scenario('A linked Table that lost a column the app reads', async ({ admin }, step) => {
    await step('an app that reads Placement\'s "label" as a linked base Table', async () => {
      await placementReadByProposalproof(admin)
      expect(await linkedCheck(admin)).toMatchObject({ ok: true, severity: 'warning', title: 'Linked Tables can be read: proposalproof' })
    })
    await step('the instance removes that column', async () => {
      await setPlacementColumns((columns) => columns.filter((c) => c.column_name !== 'label'), ['label'])
    })
    await step('the app\'s "Linked Tables can be read" check warns, naming Placement and "label"', async () => {
      const check = await linkedCheck(admin)
      expect(check).toMatchObject({ ok: false, severity: 'warning' })
      expect(check!.message).toContain('Placement')
      expect(check!.message).toContain('label')
    })
    await step('once the column is back the check passes', async () => {
      await setPlacementColumns((columns) => [...columns, { column_name: 'label', column_type: 'Data' }])
      expect(await linkedCheck(admin)).toMatchObject({ ok: true })
    })
  })
})

test('a linked Table the instance lacks, or one a base Table read refuses, is named too', async ({ admin }) => {
  await placementReadByProposalproof(admin)
  const [setting] = await sql`select updated_at from app_setting where row_id = 'proposalproof.linked_tables'`
  await admin.post('/api/save_row', { table: 'App Setting', row: { row_id: 'proposalproof.linked_tables', updated_at: setting.updated_at,
    value: JSON.stringify(['Placement', 'Nowhere', 'Role']) } })
  const { checks } = await admin.get<{ checks: { key: string; ok: boolean; message: string }[] }>('/api/instance-health')
  expect(checks.find((c) => c.key === 'linked-tables-readable:proposalproof')).toMatchObject({
    ok: false, message: 'Nowhere is not on this instance; Role is not supported as a base Table.',
  })
})
