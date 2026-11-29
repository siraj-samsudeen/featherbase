import { useEffect, useState } from 'react'
import { ClosedTableNote } from '../components/ClosedTableNote'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ApiError, api } from '../lib/api'
import { buttonClasses, cardClasses, inputClasses, labelClasses } from '@featherbase/shop-floor'

// EDS-2: the Data Source browser — introspect a source, pick tables, reflect
// them into bound Tables. Admin tooling (System Manager only server-side),
// reached from the Data Source form; the reflected Tables themselves render
// through the generic ListView/FormView (invariant 3 stays intact).

interface Candidate {
  schema: string
  table: string
  pk: string | null
  bindable: boolean
  reason?: string
  proposed_name: string
  already_reflected: string | null
  columns: {
    name: string
    data_type: string
    column_type: string
    is_pk: boolean
    references?: { schema: string; table: string; column: string } | null
    reference_table?: string | null
  }[]
}

interface IntrospectResult {
  source: string
  engine: string
  access: string
  tables: Candidate[]
}

// `connect` (`<schema>.<table>`, or a bare table) opens the screen with that
// table's schema loaded and the table chosen (#796); the user still names it
// and connects it.
function connectTarget(connect: string | undefined): { schema: string; key: string } | null {
  if (!connect) return null
  const dot = connect.lastIndexOf('.')
  return { schema: dot > 0 ? connect.slice(0, dot) : '', key: connect }
}

export default function SourceBrowser({ name, connect }: { name: string; connect?: string }) {
  const target = connectTarget(connect)
  const [schema, setSchema] = useState(target?.schema ?? '')
  const [prefix, setPrefix] = useState('')
  const [module, setModule] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  // The asked-for table is chosen once its row has loaded, and only if it can
  // be connected; a table that can't keeps its reason on screen.
  const [pending, setPending] = useState<string | null>(target?.key ?? null)
  // The name each selected table will have, keyed like `selected`; a table
  // with no entry keeps its proposed name.
  const [names, setNames] = useState<Record<string, string>>({})
  const [testResult, setTestResult] = useState<string | null>(null)
  const [reflectResult, setReflectResult] = useState<
    | { created: { table: string; name: string }[]; skipped: { table: string; reason: string }[] }
    | null
  >(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loadKey, setLoadKey] = useState(target ? 1 : 0)

  const encoded = encodeURIComponent(name)
  const introspect = useQuery({
    queryKey: ['source-introspect', name, loadKey],
    enabled: loadKey > 0,
    queryFn: () =>
      api.get<IntrospectResult>(
        `/api/table/Data%20Source/${encoded}:introspect${
          schema ? `?schema=${encodeURIComponent(schema)}` : ''
        }${prefix ? `${schema ? '&' : '?'}prefix=${encodeURIComponent(prefix)}` : ''}`,
      ),
  })

  useEffect(() => {
    if (!pending || !introspect.data) return
    const t = introspect.data.tables.find((c) => (c.schema ? `${c.schema}.${c.table}` : c.table) === pending)
    if (t?.bindable && !t.already_reflected) setSelected((prev) => new Set(prev).add(pending))
    setPending(null)
  }, [pending, introspect.data])

  function referenceTarget(column: Candidate['columns'][number]) {
    const fk = column.references
    if (!fk || column.is_pk) return null
    if (column.reference_table) return column.reference_table
    const target = introspect.data?.tables.find((t) =>
      t.schema === fk.schema && t.table === fk.table && t.pk === fk.column &&
      t.bindable && !t.already_reflected && selected.has(t.schema ? `${t.schema}.${t.table}` : t.table),
    )
    return target?.proposed_name ?? null
  }

  async function testConnection() {
    setBusy(true)
    setError(null)
    try {
      const r = await api.post<{ ok: boolean; error?: string }>(
        `/api/table/Data%20Source/${encoded}:test_connection`,
        {},
      )
      setTestResult(r.ok ? 'Connection OK' : `Failed: ${r.error}`)
    } catch (e) {
      setTestResult(e instanceof ApiError ? `Failed: ${e.message}` : 'Failed')
    } finally {
      setBusy(false)
    }
  }

  async function reflect() {
    setBusy(true)
    setError(null)
    setReflectResult(null)
    try {
      const r = await api.post<NonNullable<typeof reflectResult>>(
        `/api/table/Data%20Source/${encoded}:reflect`,
        {
          schema: schema || undefined,
          tables: [...selected],
          names: Object.fromEntries([...selected].flatMap((k) => (names[k]?.trim() ? [[k, names[k].trim()]] : []))),
          module: module || undefined,
          prefix: prefix || undefined,
        },
      )
      setReflectResult(r)
      setSelected(new Set())
      setNames({})
      setLoadKey((k) => k + 1)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Reflect failed')
    } finally {
      setBusy(false)
    }
  }

  const tables = introspect.data?.tables ?? []

  return (
    <div data-testid="source-browser">
      <div className="mb-4">
        <div className="text-xs text-ink-subtle">
          <Link to="/featherbase/admin" className="hover:text-ink">Home</Link>
          {' / '}
          <Link
            to="/featherbase/admin/table/$table/row/$name"
            params={{ table: 'Data Source', name }}
            search={{ prefill: undefined }}
            className="hover:text-ink"
          >
            Data Source
          </Link>
          {' / '}
          {name}
        </div>
        <h1 className="text-xl font-semibold text-ink">Source browser: {name}</h1>
        {introspect.data && (
          <span className="text-xs text-ink-muted">
            {introspect.data.engine} · {introspect.data.access.replace('_', '-')}
          </span>
        )}
      </div>

      <div className={cardClasses('mb-4 flex flex-wrap items-end gap-3 p-4')}>
        <label className="flex flex-col gap-1">
          <span className={labelClasses()}>Schema (optional)</span>
          <input
            className={inputClasses('w-48')}
            value={schema}
            onChange={(e) => setSchema(e.target.value)}
            placeholder="e.g. control or gold.main"
            data-testid="sb-schema"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={labelClasses()}>Name prefix (optional)</span>
          <input
            className={inputClasses('w-36')}
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            placeholder="e.g. Gold"
            data-testid="sb-prefix"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className={labelClasses()}>Module (optional)</span>
          <input
            className={inputClasses('w-40')}
            value={module}
            onChange={(e) => setModule(e.target.value)}
            placeholder={`defaults to ${name}`}
            data-testid="sb-module"
          />
        </label>
        <button
          className={buttonClasses()}
          onClick={() => setLoadKey((k) => k + 1)}
          disabled={busy || introspect.isFetching}
          data-testid="sb-load"
        >
          {introspect.isFetching ? 'Loading…' : 'Load tables'}
        </button>
        <button className={buttonClasses()} onClick={testConnection} disabled={busy} data-testid="sb-test">
          Test connection
        </button>
        {testResult && (
          <span
            className={`text-sm ${testResult === 'Connection OK' ? 'text-positive' : 'text-negative'}`}
            data-testid="sb-test-result"
          >
            {testResult}
          </span>
        )}
      </div>

      {introspect.isError && (
        <p className="mb-3 text-sm text-negative">
          {introspect.error instanceof ApiError ? introspect.error.message : 'Introspection failed'}
        </p>
      )}
      {error && <p className="mb-3 text-sm text-negative" data-testid="sb-error">{error}</p>}

      {reflectResult && (
        <div className={cardClasses('mb-4 p-4 text-sm')} data-testid="sb-result">
          {reflectResult.created.length > 0 && (
            <p>
              Created:{' '}
              {reflectResult.created.map((c, i) => (
                <span key={c.name}>
                  {i > 0 && ', '}
                  <Link
                    to="/featherbase/admin/table/$table"
                    params={{ table: c.name }}
                    search={{ filters: undefined }}
                    className="text-action hover:underline"
                  >
                    {c.name}
                  </Link>
                </span>
              ))}
            </p>
          )}
          {/* #1466: a connected Table has no row rule yet, so each says it is closed and where to open it. */}
          {reflectResult.created.map((c) => <p key={c.name} className="mt-1 text-ink-muted"><ClosedTableNote table={c.name} /></p>)}
          {reflectResult.skipped.length > 0 && (
            <p className="text-ink-muted">
              Skipped: {reflectResult.skipped.map((s) => `${s.table} (${s.reason})`).join('; ')}
            </p>
          )}
        </div>
      )}

      {tables.length > 0 && (
        <div className={cardClasses('overflow-x-auto p-0')}>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-ink-muted">
                <th className="w-8 px-3 py-2" />
                <th className="px-3 py-2">Source table</th>
                <th className="px-3 py-2">Primary key</th>
                <th className="px-3 py-2">Columns</th>
                <th className="px-3 py-2">Admin Table</th>
              </tr>
            </thead>
            <tbody>
              {tables.map((t) => {
                // Schema-qualified so same-named tables in two schemas keep
                // independent selection AND reflect the intended relation
                // (review finding 4); the server resolves qualified first.
                const key = t.schema ? `${t.schema}.${t.table}` : t.table
                const selectable = t.bindable && !t.already_reflected
                return (
                  <tr
                    key={`${t.schema}.${t.table}`}
                    className="border-b border-border last:border-0"
                    data-testid={`sb-row-${t.table}`}
                  >
                    <td className="px-3 py-2">
                      <label className="cursor-pointer">
                        <input
                          type="checkbox"
                          aria-label={`Reflect ${key}`}
                          disabled={!selectable}
                          checked={selected.has(key)}
                          onChange={() =>
                            setSelected((prev) => {
                              const next = new Set(prev)
                              if (next.has(key)) next.delete(key)
                              else next.add(key)
                              return next
                            })
                          }
                        />
                      </label>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">
                      {t.schema ? `${t.schema}.` : ''}
                      {t.table}
                    </td>
                    <td className="px-3 py-2 font-mono text-xs">{t.pk ?? '—'}</td>
                    <td className="px-3 py-2 text-xs text-ink-muted">
                      <details>
                        <summary className="cursor-pointer text-action">
                          {t.columns.length} columns · preview
                        </summary>
                        <ul className="mt-2 space-y-2" aria-label={`Columns of ${key}`}>
                          {t.columns.map((column) => {
                            const rowId = column.name === t.pk
                            const target = rowId ? null : referenceTarget(column)
                            const fk = column.references
                            return (
                              <li key={column.name}>
                                <span className="font-mono text-ink">{column.name}</span>{' '}
                                <span>({column.data_type}) → {rowId ? 'Row ID' : target ? `Reference → ${target}` : column.column_type}</span>
                                {fk && (
                                  <div>
                                    FK → {[fk.schema, fk.table, fk.column].filter(Boolean).join('.')}
                                    {!rowId && !target && (
                                      <span> · Reference requires a reflected or selected target with this key.</span>
                                    )}
                                  </div>
                                )}
                              </li>
                            )
                          })}
                        </ul>
                      </details>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {t.already_reflected ? (
                        <Link
                          to="/featherbase/admin/table/$table"
                          params={{ table: t.already_reflected }}
                          search={{ filters: undefined }}
                          className="text-action hover:underline"
                        >
                          {t.already_reflected}
                        </Link>
                      ) : t.bindable ? (
                        <input
                          className={inputClasses('w-56')}
                          aria-label={`Name for ${key}`}
                          value={names[key] ?? t.proposed_name}
                          onChange={(e) => setNames((prev) => ({ ...prev, [key]: e.target.value }))}
                        />
                      ) : (
                        <span className="text-negative">{t.reason}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {tables.length > 0 && (
        <div className="mt-4">
          <button
            className={buttonClasses({ variant: 'primary', className: 'disabled:opacity-40' })}
            onClick={reflect}
            disabled={busy || !selected.size}
            data-testid="sb-reflect"
          >
            {busy ? 'Reflecting…' : `Reflect ${selected.size || ''} table${selected.size === 1 ? '' : 's'}`}
          </button>
        </div>
      )}
    </div>
  )
}
