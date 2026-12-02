import { Button, Field, Notice, PageHeader, Select, TextInput, inputClasses } from '@featherbase/shop-floor'
import { useState, type ReactElement } from 'react'
import { ApiError, deleteRow, fieldColumns, getMeta, getRow, saveRow, uploadFile, type Column, type Row, type TableMeta } from './api'
import { useLoad, useTitles, type Titles } from './load'
import { pageHref, type Page } from './pages'
import { columnLabel } from './values'

/** One row of a Table, to add or change, drawn from its columns. `rowId` is 'new' for a new row. */
export function RowForm({ page, rowId }: { page: Page; rowId: string }) {
  const isNew = rowId === 'new'
  const meta = useLoad(`meta:${page.table}`, () => getMeta(page.table))
  const row = useLoad(`row:${page.table}:${rowId}`, () => isNew ? Promise.resolve(undefined) : getRow(page.table, rowId))
  const error = meta.error ?? row.error
  if (error) return <><PageHeader breadcrumb={<a className="text-action" href={pageHref(page)}>{page.title}</a>} title="Could not open" /><Notice tone="negative">{error.message}</Notice></>
  if (!meta.data || row.loading) return <PageHeader breadcrumb={page.title} title={isNew ? page.newLabel : rowId} />
  return <LoadedForm key={rowId} page={page} meta={meta.data} row={row.data} />
}

function startingValues(meta: TableMeta, row: Row | undefined): Record<string, string> {
  return Object.fromEntries(fieldColumns(meta).map(c => {
    const stored = row ? row[c.column_name] : c.default_value
    if (stored === null || stored === undefined) return [c.column_name, '']
    if (c.column_type === 'Date') return [c.column_name, String(stored).slice(0, 10)]
    if (c.column_type === 'Check') return [c.column_name, stored === true || stored === 1 || stored === '1' ? '1' : '']
    if (['Currency', 'Float', 'Int'].includes(c.column_type)) return [c.column_name, String(Number(stored))]
    return [c.column_name, String(stored)]
  }))
}

function toStored(column: Column, value: string): unknown {
  if (value === '') return null
  if (['Currency', 'Float'].includes(column.column_type)) return Number(value)
  if (column.column_type === 'Int') return Math.trunc(Number(value))
  if (column.column_type === 'Check') return value === '1'
  return value
}

function LoadedForm({ page, meta, row: loaded }: { page: Page; meta: TableMeta; row: Row | undefined }) {
  // The row as last saved, so a second save sends the version the server now holds.
  const [row, setRow] = useState(loaded)
  const columns = fieldColumns(meta)
  const writable = new Set(row ? columns.map(c => c.column_name) : meta.creatable_columns)
  const titles = useTitles(columns.filter(c => c.column_type === 'Reference' && c.reference_table).map(c => c.reference_table!))
  const [values, setValues] = useState(() => startingValues(meta, row))
  const [problem, setProblem] = useState<{ message: string; fields?: Record<string, string> }>()
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  // Files chosen on a new row: uploaded onto it right after its first save.
  const [pending, setPending] = useState<Record<string, File>>({})
  const titleColumn = meta.title_column ?? columns[0]?.column_name

  async function save() {
    const missing = columns.filter(c => c.reqd && !values[c.column_name])
    if (missing.length) return setProblem({ message: `Fill in ${missing.map(columnLabel).join(', ')}.`, fields: Object.fromEntries(missing.map(c => [c.column_name, 'Required'])) })
    setBusy(true); setProblem(undefined)
    try {
      const changes = Object.fromEntries(columns.filter(c => writable.has(c.column_name)).map(c => [c.column_name, toStored(c, values[c.column_name])]))
      let result = await saveRow(page.table, row ? { ...row, ...changes } : changes)
      if (!row && Object.keys(pending).length) {
        try {
          const urls: Record<string, string> = {}
          for (const [column, file] of Object.entries(pending)) urls[column] = await uploadFile(page.table, result.row_id, file)
          result = await saveRow(page.table, { ...result, ...urls })
        } catch (error) {
          // The row is saved; stay on it so the file can be tried again.
          history.replaceState(null, '', pageHref(page, result.row_id))
          setRow(result); setPending({})
          return setProblem({ message: `Saved, but the file did not upload: ${error instanceof Error ? error.message : String(error)}` })
        }
      }
      setSaved(true)
      if (!row) location.hash = pageHref(page, result.row_id)
      else setRow(result)
    } catch (error) {
      setProblem(error instanceof ApiError ? { message: error.message, fields: error.fields } : { message: String(error) })
    } finally { setBusy(false) }
  }

  async function remove() {
    if (!row || !confirm(`Delete ${String(row[titleColumn ?? 'row_id'] ?? row.row_id)}? This cannot be undone.`)) return
    setBusy(true)
    try { await deleteRow(page.table, row); location.hash = pageHref(page) }
    catch (error) { setProblem({ message: error instanceof Error ? error.message : String(error) }); setBusy(false) }
  }

  const heading = row ? String(row[titleColumn ?? 'row_id'] || row.row_id) : page.newLabel
  return <>
    <PageHeader
      breadcrumb={<a className="text-action" href={pageHref(page)}>{page.title}</a>}
      title={heading}
      count={row?.row_id}
      status={saved && !busy ? <span className="text-sm text-ink-muted">Saved</span> : undefined}
      actions={<div className="flex gap-2">
        {row && <Button variant="danger" onClick={remove} disabled={busy}>Delete</Button>}
        <Button variant="secondary" onClick={() => { location.hash = pageHref(page) }}>Back to list</Button>
        <Button variant="primary" onClick={save} loading={busy}>Save</Button>
      </div>}
    />
    {problem && <Notice tone="negative">{problem.message}</Notice>}
    <form className="grid gap-x-6 gap-y-4 md:grid-cols-2" onSubmit={e => { e.preventDefault(); void save() }}>
      {columns.map(column => <div key={column.column_name} className={column.column_type === 'Long Text' || column.column_type === 'Text' ? 'md:col-span-2' : ''}>
        <Field label={<>{columnLabel(column)}{column.reqd && <span className="text-negative"> *</span>}</>} error={problem?.fields?.[column.column_name]}>
          {input(column, values[column.column_name], value => { setSaved(false); setValues(v => ({ ...v, [column.column_name]: value })) },
            !writable.has(column.column_name) || column.read_only, titles.data, {
              file: pending[column.column_name],
              pick: async file => {
                if (!row) return setPending(p => ({ ...p, [column.column_name]: file }))
                const url = await uploadFile(page.table, row.row_id, file)
                setSaved(false); setValues(v => ({ ...v, [column.column_name]: url }))
              },
              clear: () => { setSaved(false); setPending(({ [column.column_name]: _, ...rest }) => rest); setValues(v => ({ ...v, [column.column_name]: '' })) },
            })}
        </Field>
      </div>)}
      <button type="submit" hidden />
    </form>
  </>
}

type FieldControl = ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' }>

function input(column: Column, value: string, set: (value: string) => void, readOnly: boolean, titles: Titles | undefined, attach: AttachProps): FieldControl {
  const common = { value, disabled: readOnly, onChange: (e: { target: { value: string } }) => set(e.target.value) }
  switch (column.column_type) {
    case 'Attach': case 'Attach Image': return <AttachInput {...attach} value={value} readOnly={readOnly} />
    case 'Choice':
      return <Select {...common}>
        <option value="">—</option>
        {(column.choices ?? '').split('\n').filter(Boolean).map(choice => <option key={choice}>{choice}</option>)}
      </Select>
    case 'Reference': {
      const options = [...(titles?.get(column.reference_table ?? '') ?? new Map<string, string>())].sort((a, b) => a[1].localeCompare(b[1]))
      return <Select {...common}>
        <option value="">—</option>
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </Select>
    }
    case 'Date': return <TextInput type="date" {...common} />
    case 'Currency': case 'Float': return <TextInput type="number" step="0.01" inputMode="decimal" {...common} />
    case 'Int': return <TextInput type="number" step="1" inputMode="numeric" {...common} />
    case 'Check': return <Select {...common}><option value="">No</option><option value="1">Yes</option></Select>
    case 'Long Text': case 'Text': return <textarea rows={4} className={inputClasses()} {...common} />
    default: return <TextInput {...common} />
  }
}

type AttachProps = { file?: File; pick: (file: File) => Promise<void>; clear: () => void }

/** Bills arrive as a photo or a PDF. */
const ACCEPT = 'image/*,application/pdf'
const accepted = (file: File) => file.type.startsWith('image/') || file.type === 'application/pdf'
const isImage = (address: string) => /\.(png|jpe?g|gif|webp|heic|bmp)$/i.test(address)
const fileName = (address: string) => decodeURIComponent(address.split('/').pop() ?? 'Open file').replace(/^[0-9a-f]{16}_/, '')

/** A photo or PDF: chosen here, uploaded onto the row (on a new row, right after its first save), opened or removed. */
function AttachInput({ file, pick, clear, value, readOnly, ...field }: AttachProps & { value: string; readOnly: boolean; id?: string }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  async function choose(chosen: File | undefined) {
    if (!chosen) return
    if (!accepted(chosen)) return setError('Choose a photo or a PDF.')
    setBusy(true); setError(undefined)
    try { await pick(chosen) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const has = Boolean(value || file)
  return <div className="flex flex-col gap-2 text-sm">
    {value && isImage(value) && <a href={value} target="_blank" rel="noreferrer"><img src={value} alt={fileName(value)} className="max-h-40 rounded-md border border-border" /></a>}
    <div className="flex flex-wrap items-center gap-3">
      {value && <a className="text-action" href={value} target="_blank" rel="noreferrer">{fileName(value)}</a>}
      {!value && file && <span>{file.name} <span className="text-ink-muted">· uploads when you save</span></span>}
      {!readOnly && <label className="cursor-pointer text-action">
        {busy ? 'Uploading…' : has ? 'Replace' : 'Upload photo or PDF'}
        <input {...field} type="file" accept={ACCEPT} className="sr-only" disabled={busy} onChange={e => { void choose(e.target.files?.[0]); e.target.value = '' }} />
      </label>}
      {has && !readOnly && <button type="button" className="text-ink-muted" onClick={() => { setError(undefined); clear() }}>Remove</button>}
    </div>
    {error && <span className="text-negative">{error}</span>}
  </div>
}
