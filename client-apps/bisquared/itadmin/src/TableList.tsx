import { Button, DataList, PageHeader, RecordLink, SearchInput, Select, fmtExact, type DataColumn } from '@featherbase/shop-floor'
import { useState } from 'react'
import { fieldColumns, getMeta, listRows, type Row, type TableMeta } from './api'
import { useLoad, useTitles } from './load'
import { pageHref, type Page } from './pages'
import { CellValue, columnLabel, isNumeric } from './values'

/** Every row of one Table, drawn from its columns: search, a filter per Choice column, and the sum of each amount. */
export function TableList({ page }: { page: Page }) {
  const meta = useLoad(`meta:${page.table}`, () => getMeta(page.table))
  if (meta.error) return <p role="alert">{meta.error.message}</p>
  if (!meta.data) return <PageHeader title={page.title} />
  return <LoadedList page={page} meta={meta.data} />
}

function LoadedList({ page, meta }: { page: Page; meta: TableMeta }) {
  const columns = fieldColumns(meta)
  const shown = columns.filter(c => c.in_list_view)
  const rows = useLoad(`rows:${page.table}`, () => listRows(page.table, columns.map(c => c.column_name)))
  const titles = useTitles(shown.filter(c => c.column_type === 'Reference' && c.reference_table).map(c => c.reference_table!))
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const choiceColumns = shown.filter(c => c.column_type === 'Choice')
  const titleColumn = meta.title_column ?? columns[0]?.column_name ?? 'row_id'

  const query = search.trim().toLowerCase()
  const visible = (rows.data ?? []).filter(row =>
    Object.entries(filters).every(([column, value]) => !value || row[column] === value)
    && (!query || columns.some(c => String(row[c.column_name] ?? '').toLowerCase().includes(query)) || row.row_id.toLowerCase().includes(query)))

  const listColumns: DataColumn<Row>[] = shown.map(column => column.column_name === titleColumn
    ? { key: column.column_name, header: columnLabel(column), phone: 'title',
        cell: row => <RecordLink table={page.table} rowId={row.row_id} name={String(row[titleColumn] || row.row_id)} detail={row[titleColumn] ? row.row_id : undefined} /> }
    : { key: column.column_name, header: columnLabel(column), align: isNumeric(column) ? 'end' : 'start',
        phone: column.column_type === 'Choice' ? 'status' : 'meta',
        cell: row => <CellValue column={column} value={row[column.column_name]} titles={titles.data} /> })

  const sums = shown.filter(c => c.column_type === 'Currency').map(c =>
    `${columnLabel(c)}: ${fmtExact(visible.reduce((total, row) => total + (Number(row[c.column_name]) || 0), 0))}`)

  return <>
    <PageHeader
      breadcrumb="Admin"
      title={page.title}
      count={rows.data && `${visible.length} of ${rows.data.length}${sums.length ? ` · ${sums.join(' · ')}` : ''}`}
      actions={<Button variant="primary" onClick={() => { location.hash = pageHref(page, 'new') }}>{page.newLabel}</Button>}
    />
    <div className="flex flex-wrap items-end gap-3">
      <div className="w-72"><SearchInput aria-label={`Search ${page.title}`} placeholder={`Search ${page.title}`} value={search} onChange={e => setSearch(e.target.value)} /></div>
      {choiceColumns.map(column => <label key={column.column_name} className="flex flex-col gap-1 text-sm text-ink-muted">
        {columnLabel(column)}
        <Select value={filters[column.column_name] ?? ''} onChange={e => setFilters({ ...filters, [column.column_name]: e.target.value })}>
          <option value="">All</option>
          {(column.choices ?? '').split('\n').filter(Boolean).map(choice => <option key={choice}>{choice}</option>)}
        </Select>
      </label>)}
    </div>
    <DataList
      caption={page.title}
      rows={visible}
      columns={listColumns}
      rowKey={row => row.row_id}
      state={rows.error ? 'error' : rows.data ? 'ready' : 'loading'}
      error={rows.error?.message}
      onRetry={rows.reload}
      empty={rows.data?.length
        ? { title: 'Nothing matches', body: 'Clear the search or a filter to see more.' }
        : { title: `No ${page.title.toLowerCase()} yet`, action: <Button variant="primary" onClick={() => { location.hash = pageHref(page, 'new') }}>{page.newLabel}</Button> }}
    />
  </>
}
