// Forecasting's calls into the platform: Shop Floor's app client (#1536, #1554), named for Forecasting. The paging,
// the version header, the refusals and the reload when View as ends are the client's; this file only names the app
// and keeps the pages' own words for what they read.
import type { RowPersonLabel } from '@featherbase/shop-floor'
import { appClient, type RowFilter, type RowPeople as PeopleOn } from '@featherbase/shop-floor/app-client'
import { version } from '../package.json'
import { NO_PLACES } from './scoped'

export { ApiError } from '@featherbase/shop-floor/app-client'

const forecasting = appClient('forecasting', version)

/** A person named on a row, as the platform answers (#1496): name, label, whether the viewer may open them, and the
 *  tester when a tester acting as them put them there. Drawn with RowPersonLabel. */
export type RowPerson = Parameters<typeof RowPersonLabel>[0]['person']
/** Row id → person column → who. */
export type RowPeople = PeopleOn<RowPerson>

/** One of the app's read operations (server.ts reads), as the signed-in person. */
export const readOp = forecasting.read

/** The rows of a Table that match the filters, with when each last changed. Retired rows are left out unless `withRetired`. */
export const listWhere = <T>(table: string, fields: string[], filters: RowFilter[], orderBy = 'row_id asc', { withRetired = false } = {}): Promise<T[]> =>
  forecasting.table(table).rows<T>(['updated_at', ...fields], { filters, orderBy, withRetired })
/** A read-only copy's rows that the person may see, matching `filters`: the platform keeps them to the person's
 *  places on the org chart (#1454). */
export const listCopy = <T>(table: string, fields: string[], filters: RowFilter[]): Promise<T[]> => forecasting.table(table).rows<T>(fields, { filters })
/** A review Table's rows (answers, changes, questions, day explanations) the person may see: within their places,
 *  and the rows they wrote (#1454). `_subTables` is kept for the callers; a Sub-table's rows are read by the parent. */
export const listReview = <T>(table: string, fields: string[], filters: RowFilter[], orderBy = 'row_id asc', _subTables: string[] = []): Promise<T[]> =>
  listWhere<T>(table, fields, filters, orderBy)
/** One row, with its sub-table rows. */
export const getRow = <T>(table: string, rowId: string): Promise<T> => forecasting.table(table).row<T>(rowId)
export const saveRow = (table: string, row: Record<string, unknown>) => forecasting.table(table).save(row)
/** Retires a row (#859): it stays, named wherever it was used, and is no longer offered. Says why. */
export const retireRow = (table: string, rowId: string, reason: string) => forecasting.table(table).retire(rowId, reason)
/** Who is named on rows of a Table (#1498), with the Act as mark. */
export const rowPeople = (table: string, rows: string[], columns: string[]): Promise<RowPeople> => forecasting.table(table).people<RowPerson>(rows, columns)

/** Whether a read was refused because the person may not read Forecasting's data at all. */
export const refusedAccess = (e: unknown) => (e as { status?: number } | null)?.status === 403 || (e instanceof Error && e.message.includes(NO_PLACES))
