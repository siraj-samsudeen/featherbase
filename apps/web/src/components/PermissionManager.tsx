import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '../lib/api'
import { buttonClasses, cardClasses, columnAlignClasses } from '@featherbase/shop-floor'

// SET-003: edit the Permission matrix (roles × actions) for a Table at
// the basic level. System-Manager-only; changes take effect immediately because
// the server reads Permission live on every request.

const FLAGS = [
  { key: 'can_read', label: 'Read' },
  { key: 'can_write', label: 'Write' },
  { key: 'can_create', label: 'Create' },
  { key: 'can_delete', label: 'Delete' },
  { key: 'can_submit', label: 'Submit' },
  { key: 'can_cancel', label: 'Cancel' },
  { key: 'can_amend', label: 'Amend' },
] as const

type Flags = Record<string, boolean>
interface PermissionsResponse {
  table: string
  roles: string[]
  perms: (Flags & { name: string; role: string })[]
}

export function PermissionManager({ table }: { table: string }) {
  const q = useQuery({
    queryKey: ['permissions', table],
    queryFn: () => api.get<PermissionsResponse>(`/api/permissions/${encodeURIComponent(table)}`),
  })
  const [matrix, setMatrix] = useState<Record<string, Flags>>({})
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState(0)

  useEffect(() => {
    if (!q.data) return
    const next: Record<string, Flags> = {}
    for (const role of q.data.roles) {
      const existing = q.data.perms.find((p) => p.role === role)
      next[role] = Object.fromEntries(
        FLAGS.map((f) => [f.key, existing ? Boolean(existing[f.key]) : false]),
      )
    }
    setMatrix(next)
    setDirty(new Set())
  }, [q.data])

  function toggle(role: string, key: string) {
    setMatrix((m) => ({ ...m, [role]: { ...m[role], [key]: !m[role][key] } }))
    setDirty((d) => new Set(d).add(role))
  }

  async function save() {
    setSaving(true)
    setError(null)
    try {
      for (const role of dirty)
        await api.post(`/api/permissions/${encodeURIComponent(table)}`, { role, ...matrix[role] })
      setDirty(new Set())
      setSavedAt(Date.now())
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  if (q.isError)
    return (
      <div className={cardClasses('p-4 text-sm text-negative')} data-testid="perm-error">
        {q.error instanceof ApiError ? q.error.message : 'Cannot load permissions'}
      </div>
    )
  if (!q.data) return <div className="p-4 text-ink-subtle">Loading…</div>

  return (
    <div data-testid="permission-manager" className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold text-ink">Permissions — {table}</h1>
        <div className="flex items-center gap-3">
          {savedAt > 0 && !dirty.size && (
            <span className="text-sm text-positive" data-testid="perm-saved">
              Saved
            </span>
          )}
          <button
            className={buttonClasses({ variant: 'primary' })}
            data-testid="perm-save"
            disabled={saving || !dirty.size}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      {error && (
        <div className={cardClasses('p-3 text-sm text-negative')} data-testid="perm-save-error">
          {error}
        </div>
      )}

      <div className={cardClasses('overflow-x-auto')}>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-ink-muted">
              <th className={`px-3 py-2 font-medium ${columnAlignClasses()}`}>Role</th>
              {FLAGS.map((f) => (
                <th key={f.key} className={`px-3 py-2 font-medium ${columnAlignClasses()}`}>
                  {f.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {q.data.roles.map((role) => (
              <tr key={role} className="border-b border-border last:border-0">
                <td className={`px-3 py-2 font-medium text-ink ${columnAlignClasses()}`}>{role}</td>
                {FLAGS.map((f) => (
                  <td key={f.key} className={`px-3 py-2 ${columnAlignClasses()}`}>
                    {/* The label is the thumb-sized target on a touch screen (index.css). */}
                    <label className="cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid={`perm-${role}-${f.key}`}
                        checked={matrix[role]?.[f.key] ?? false}
                        onChange={() => toggle(role, f.key)}
                      />
                    </label>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
