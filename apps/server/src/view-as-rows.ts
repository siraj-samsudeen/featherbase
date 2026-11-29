// #1466: View as made clear. While a tester views as someone, each list says how many of its Table's rows that
// person reads, and the tester is led to the check of why. Both are the tester's own questions about the person
// they view, so they run as the tester (viewAsRoute), never as the person. The counts are Check access's own
// (countRowsRead, countAllRows) and share its one length of time. Counts and reasons only: no row leaves here.
import { checkAccess, counterWithin, countAllRows, countRowsRead, sideBySide, type AccessCheck } from './access-check'
import type { SessionUser } from './auth'
import { AppError } from './errors'
import { getMeta } from './meta'
import { isPrivileged } from './permissions'
import { activeViewAs } from './view-as'

export interface ViewAsRows {
  /** The rows of the Table the person viewed reads in a list. Null when not counted, or not theirs to read. */
  reads: number | null
  /** Every row of the Table, for a tester who may know it: one who may open Check access, or who reads every row
   *  of it themself. Null otherwise, and when not counted. */
  total: number | null
  /** Whether the tester may open the check of why: a System Manager. */
  why: boolean
}

const NOTHING: ViewAsRows = { reads: null, total: null, why: false }
/** A Table that one of them may not read (or that is not there) has no count; any other failure is a real one. */
const unless = (error: unknown): null => {
  if (error instanceof AppError) return null
  throw error
}

export async function viewAsRows(tester: SessionUser, table: string): Promise<ViewAsRows> {
  const viewing = await activeViewAs(tester)
  if (!viewing) return NOTHING
  const meta = await getMeta(table)
  // a view's list is its own narrowing of its base, a Sub-table's rows follow the row that holds them, and a
  // connected Table's rows live on its source: none has a count of its own to say
  if (meta.kind !== 'table' || meta.data_source) return NOTHING
  const count = counterWithin()
  const why = await isPrivileged(tester.row_id)
  const counts = sideBySide()
  const asked = [
    counts.start(countRowsRead(meta, viewing.as.person, count).catch(unless)),
    counts.start(countAllRows(meta, count)),
    counts.start(why ? Promise.resolve(null) : countRowsRead(meta, tester.row_id, count).catch(unless)),
  ] as const
  // every count has ended before the answer, or a failure, is given
  await counts.settled()
  const [reads, total, own] = await Promise.all(asked)
  // the person may not read the Table at all: the list says so itself
  if (reads === null) return { ...NOTHING, why }
  return { reads, total: total !== null && (why || own === total) ? total : null, why }
}

/** The check of the person viewed on one Table, for a tester who may open Check access. */
export async function viewAsCheck(tester: SessionUser, table: string): Promise<AccessCheck> {
  if (!(await isPrivileged(tester.row_id))) throw new AppError('PermissionError', 'Requires the System Manager role')
  const viewing = await activeViewAs(tester)
  if (!viewing) throw new AppError('ConflictError', 'You are not viewing as anyone')
  return checkAccess(viewing.as.person, table, tester.row_id, async () => false)
}
