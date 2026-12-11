// #1566: a hand-made Placement Table that the made-up app proposalproof reads
// as a linked base Table, for the tests of who reads a Table.
import { resolve } from 'node:path'
import { expect } from 'vitest'
import type { TestClient } from 'feather-testing-postgres'
import { discoverPackages } from '../src/runtime-packages'

/** The made-up app that reads Placement as a linked base Table. */
export const READER = resolve('../..', 'test-apps/proposal-proof')

/** A hand-made Placement with one row, read by proposalproof as a linked base Table. */
export async function placementReadByProposalproof(admin: TestClient) {
  expect(await discoverPackages([READER])).toEqual([])
  await admin.post('/api/install_app', { name: 'proposalproof' })
  await admin.post('/api/table_def', { name: 'Placement', id_pattern: 'field:placement_id', columns: [
    { column_name: 'placement_id', column_type: 'Data', reqd: true },
    { column_name: 'label', column_type: 'Data' }, { column_name: 'site', column_type: 'Data' },
    { column_name: 'starts_on', column_type: 'Date' }, { column_name: 'ends_on', column_type: 'Date' },
  ] })
  await admin.post('/api/save_row', { table: 'App Setting', row: { row_id: 'proposalproof.linked_tables', value: JSON.stringify(['Placement']) } })
  await admin.post('/api/save_row', { table: 'Placement', row: { placement_id: 'P-1', label: 'Sarees', site: 'North' } })
}
