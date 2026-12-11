// #1541: the area picker's columns, read from the areas an app declares. One loader for the Admin and
// every app; the caller says only how a level's rows are read. A made-up hierarchy: Region, Depot, Bay.
import { describe, expect, test } from 'vitest'
import { areaAxes, areaFilters, areaLevels, areaLoader, type AreaRead, type DeclaredArea } from '@featherbase/shop-floor'

const DECLARED: DeclaredArea[] = [{
  name: 'Network', whole: 'Whole network',
  levels: [
    { table: 'Region', title: 'region_name', label: 'Region', plural: 'regions' },
    { table: 'Depot', title: 'name', parent: 'region', label: 'Depot', plural: 'depots', adminLabel: 'Site', adminPlural: 'sites', filters: [['is_depot', '=', 1]] },
    { table: 'Bay', title: 'name', parent: 'depot', label: 'Bay', plural: 'bays' },
  ],
}]
const ROWS: Record<string, Record<string, unknown>[]> = {
  Region: [{ row_id: 'r1', region_name: 'North' }, { row_id: 'r2', region_name: '  ' }],
  Depot: [{ row_id: 'd1', name: 'Harbour', region: 'r1', is_depot: 1 }, { row_id: 'd2', name: 'Office', region: 'r1', is_depot: 0 }, { row_id: 'd3', name: 'Hill', region: 'r2', is_depot: 1 }],
  Bay: [{ row_id: 'b1', name: 'Bay 1', depot: 'd1' }, { row_id: 'b2', name: 'Bay 2', depot: 'd1' }],
}

/** A stand-in for the platform's list read: the level's own filters and the narrowing under the row picked. */
function reader(refuse: string[] = []) {
  const reads: AreaRead[] = []
  const rows = async (read: AreaRead) => {
    reads.push(read)
    if (refuse.includes(read.level.table)) throw new Error('Forbidden')
    const data = ROWS[read.level.table]!.filter(row => areaFilters(read).every(([field, , value]) => row[field] === value))
    return { data: data.slice(0, read.limit), total: data.length }
  }
  return { reads, load: areaLoader(areaLevels(DECLARED), rows) }
}
const [network] = areaAxes(DECLARED)

describe('the areas an app declares, for the area picker', () => {
  test("a staff screen says the level's own words, an admin screen its admin words where it has them", () => {
    expect(areaAxes(DECLARED)).toEqual([{ name: 'Network', whole: 'Whole network', levels: [
      { table: 'Region', label: 'Region', plural: 'regions' }, { table: 'Depot', label: 'Depot', plural: 'depots' }, { table: 'Bay', label: 'Bay', plural: 'bays' }] }])
    expect(areaAxes(DECLARED, 'admin')[0]!.levels.map(level => [level.label, level.plural])).toEqual([['Region', 'regions'], ['Site', 'sites'], ['Bay', 'bays']])
  })

  test('a column lists the level in name order, each row counting the next level under it by that level\'s own filters', async () => {
    const { reads, load } = reader()
    expect(await load(network!, 0, null)).toEqual([{ id: 'r1', name: 'North', count: 1 }, { id: 'r2', name: 'r2', count: 1 }])
    expect(reads[0]).toMatchObject({ under: [], fields: ['row_id', 'region_name'], limit: 500, orderBy: 'region_name asc' })
    expect(reads[1]).toMatchObject({ under: [['region', '=', 'r1']], fields: ['row_id'], limit: 1 })
    expect(reads[1]!.orderBy).toBeUndefined()
  })

  test('a column under a picked row holds only that row\'s, and the last level counts nothing', async () => {
    const { reads, load } = reader()
    expect(await load(network!, 1, { id: 'r1', name: 'North' })).toEqual([{ id: 'd1', name: 'Harbour', count: 2 }])
    expect(await load(network!, 2, { id: 'd1', name: 'Harbour' })).toEqual([{ id: 'b1', name: 'Bay 1' }, { id: 'b2', name: 'Bay 2' }])
    expect(reads.filter(read => read.level.table === 'Bay' && read.limit === 500)).toHaveLength(1)
  })

  test('a row stays to pick when the level under it may not be read, with no count', async () => {
    expect(await reader(['Bay']).load(network!, 1, { id: 'r1', name: 'North' })).toEqual([{ id: 'd1', name: 'Harbour' }])
  })

  test('a column that may not be read is refused, for the picker to say so', async () => {
    await expect(reader(['Region']).load(network!, 0, null)).rejects.toThrow('Forbidden')
  })
})
