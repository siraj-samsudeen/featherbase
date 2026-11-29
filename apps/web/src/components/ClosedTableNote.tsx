import { Link } from '@tanstack/react-router'
import { tableHref } from 'shared'
import { RecordLink } from '@featherbase/shop-floor'

/** #1466: what the result of making a Table says. A Table made by the builder or an import has no row rule
 *  (#1459), so only System Managers read its rows; its Access page is where that is changed. */
export function ClosedTableNote({ table }: { table: string }) {
  return (
    <span data-testid="closed-table-note">
      <RecordLink table="Table" rowId={table} name={table} href={tableHref(table)} /> is closed: only System Managers read its rows until it has a row rule.{' '}
      <Link to="/featherbase/admin/table/$table/access" params={{ table }} className="text-action underline" data-testid="closed-table-access">Set who reads it</Link>
    </span>
  )
}
