import type { ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { tableHref } from 'shared'
import { RecordLink } from '@featherbase/shop-floor'

/** A record named on an Admin page, opened in place (no page load), so a page with something unsaved asks before
 *  it is left this way as any other. */
export function AdminRecordLink(props: { table: string; rowId: string; name: string; href?: string; canOpen?: boolean }) {
  const navigate = useNavigate()
  return <RecordLink {...props} onNavigate={(href) => void navigate({ href })} />
}

/** A Table by its label, opening its list (or `href`). */
export const TableLink = ({ table, label, href, canOpen = true }: { table: string; label: string; href?: string; canOpen?: boolean }) =>
  <AdminRecordLink table="Table" rowId={table} name={label} href={href ?? tableHref(table)} canOpen={canOpen} />
export const RoleLink = ({ role }: { role: string }) => <AdminRecordLink table="Role" rowId={role} name={role} />
/** The Apps page with one app's details chosen. */
export const appDetailsHref = (name: string) => `/featherbase/admin/apps?app=${encodeURIComponent(name)}`
/** An app by its title, opening that app's details on the Apps page. */
export const AppLink = ({ name, title }: { name: string; title: string }) => <AdminRecordLink table="Installed App" rowId={name} name={title} href={appDetailsHref(name)} />

/** "Check access" for a person and a Table; either may be left to choose on the page. */
export function checkAccessHref(person?: string, table?: string): string {
  const search = new URLSearchParams({ ...(person ? { person } : {}), ...(table ? { table } : {}) }).toString()
  return `/featherbase/admin/access/check${search ? `?${search}` : ''}`
}

/** A list of the Admin narrowed to the rows that concern one Table: where a further limit on it is edited. */
export function ListLink({ table, filters, testid, children }: { table: string; filters: [string, string, unknown][]; testid: string; children: ReactNode }) {
  return <Link to="/featherbase/admin/table/$table" params={{ table }} search={{ filters: JSON.stringify(filters) }} className="font-medium text-action underline-offset-2 hover:underline" data-testid={testid}>{children}</Link>
}

/** Links in a line: "A", "A and B", "A, B and C". */
export function Listed({ items, last = 'and' }: { items: ReactNode[]; last?: string }) {
  return <>{items.map((item, i) => <span key={i}>{i > 0 && (i === items.length - 1 ? ` ${last} ` : ', ')}{item}</span>)}</>
}
