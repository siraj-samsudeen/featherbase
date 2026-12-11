import { useQuery } from '@tanstack/react-query'
import { areaAxes, areaFilters, areaLevels, areaLoader as declaredAreaLoader, type AreaAxis, type DeclaredArea, type DeclaredAreaLevel } from '@featherbase/shop-floor'
import { api, listResource } from './api'
import { useWhoAmI } from './session'

// #1282 G1–G6: the areas the installed apps declare (Location, Merchandise …), as the
// Admin's area picker shows them: an admin screen's words (a Site is "Site", G6).
// The walk itself is Shop Floor's (declared-areas.ts, #1541); here is only how the Admin reads a level.

/** The declared areas, for an admin screen, and how to read each of their levels. */
export function useAppAreas(): { axes: AreaAxis[]; levels: Map<string, DeclaredAreaLevel> } {
  const whoami = useWhoAmI().data
  const catalog = useQuery({
    queryKey: ['app-catalog'],
    queryFn: () => api.get<{ areas?: DeclaredArea[] }[]>('/api/app_catalog'),
    enabled: Boolean(whoami),
  })
  const declared = (catalog.data ?? []).flatMap((app) => app.areas ?? [])
  return { axes: areaAxes(declared, 'admin'), levels: areaLevels(declared) }
}

/** A column of the area picker: the level's rows under the row picked before it, each counting the next level's under it. */
export function areaLoader(levels: Map<string, DeclaredAreaLevel>) {
  return declaredAreaLoader(levels, async (read) => {
    const { data, total } = await listResource(read.level.table, { filters: areaFilters(read), fields: read.fields, order_by: read.orderBy, limit_page_length: read.limit })
    return { data: data as Record<string, unknown>[], total }
  })
}
