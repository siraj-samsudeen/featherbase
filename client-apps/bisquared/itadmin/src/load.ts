import { useCallback, useEffect, useState } from 'react'
import { getMeta, listRows } from './api'

export type Loaded<T> = { data?: T; error?: Error; loading: boolean; reload: () => void }

/** Loads once per key, and again on reload(). */
export function useLoad<T>(key: string, load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ key: string; data?: T; error?: Error }>({ key: '' })
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    load().then(data => live && setState({ key, data }), (error: Error) => live && setState({ key, error }))
    return () => { live = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tick])
  const reload = useCallback(() => setTick(t => t + 1), [])
  const current = state.key === key
  return { data: current ? state.data : undefined, error: current ? state.error : undefined, loading: !current, reload }
}

/** Per referenced Table, the readable names of its rows (its title column): table → row id → name. */
export type Titles = Map<string, Map<string, string>>

export function useTitles(tables: string[]): Loaded<Titles> {
  const unique = [...new Set(tables)].sort()
  return useLoad(`titles:${unique.join(',')}`, async () => new Map(await Promise.all(unique.map(async table => {
    const meta = await getMeta(table)
    const title = meta.title_column ?? 'row_id'
    const rows = await listRows(table, title === 'row_id' ? [] : [title])
    return [table, new Map(rows.map(row => [row.row_id, String(row[title] ?? row.row_id)]))] as const
  }))))
}
