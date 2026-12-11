// Equipment's calls into the platform: Shop Floor's app client (#1536, #1554, #1561), named for Equipment. The paging,
// the version header, the refusals and the reload when View as ends are the client's; this file keeps the pages' own
// words for what they read and write.
import { appClient, type RowFilter } from '@featherbase/shop-floor/app-client'
import { version } from '../package.json'

export { ApiError } from '@featherbase/shop-floor/app-client'

const equipment = appClient('equipment', version, { storedSignIn: true })

/** Who is signed in, as the platform says: the page's first read (main.tsx). */
export const whoAmI = <T>(): Promise<T> => equipment.signedIn<T>()

/** Every row of a Table the person may read, in the Table's own order unless `order_by` says otherwise. */
export const listAll = <T>(table: string, params: { fields: string[]; filters?: unknown[]; order_by?: string }): Promise<T[]> =>
  equipment.table(table).rows<T>(params.fields, { filters: params.filters as RowFilter[] | undefined, orderBy: params.order_by ?? null })

/** One row, with its sub-table rows. */
export const getRow = <T>(table: string, rowId: string): Promise<T> => equipment.table(table).row<T>(rowId)

/** The people who may be named on a Table's rows. */
export const members = <T>(table: string): Promise<T[]> => equipment.table(table).members<T>()

/** Upload a private photo for a count line, before the asset exists. */
export const uploadAssetPhoto = (file: File): Promise<string> => equipment.table('equipment.asset').uploadPrivate(file)

/** Upload a private photo for the repair jobs Table, before the job exists. */
export const uploadJobPhoto = (file: File): Promise<string> => equipment.table('equipment.job').uploadPrivate(file)

/** The signed-in person's ID, as stored when the page opened. */
export function myId(): string {
  try { return JSON.parse(localStorage.getItem('fc_user') ?? 'null')?.row_id ?? '' } catch { return '' }
}

export const runAction = <T>(name: string, payload: unknown): Promise<T> => equipment.act<T>(name, payload as Record<string, unknown>)

export const save = <T>(table: string, row: Record<string, unknown>): Promise<T> => equipment.table(table).save(row) as Promise<T>
