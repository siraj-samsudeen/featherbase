// #1523: a column changed by hand on an app's Table is a difference from what the app declares.
import { describe, expect } from 'vitest'
import { test } from './pg-test'
import { provisionApp } from '../src/app-lifecycle'
import { createTable } from '../src/table-engine'
import { renameColumn } from '../src/table-rename'
import { appTableDifferences } from '../src/app-differences'

describe("an app's Tables against what it declares", () => {
  test('a column renamed by hand is one declared column missing and one undeclared', async () => {
    const declared = [{ name: 'md.site', columns: [{ column_name: 'title' }, { column_name: 'city' }] }]
    await provisionApp('md', async () => {
      await createTable({ name: 'md.site', columns: [{ column_name: 'title', column_type: 'Data' }, { column_name: 'city', column_type: 'Data' }] }, 'md')
      expect(await appTableDifferences('md', declared)).toEqual([])
      await renameColumn('md.site', 'city', 'town')
    })
    expect(await appTableDifferences('md', declared)).toEqual(['md.site.city is missing', 'md.site.town is a column the app does not declare'])
  })
})
