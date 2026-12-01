// #1227 (Siraj, 16-Nov): every record shown is a link that opens it, or plain text only where the viewer may not
// open it. Stores (Site) and people (Employee) are the instance's own Tables, read through the org chart; whether the
// signed-in person may open them is asked of Featherbase, once per Table: its description answers only someone who
// may read it (Dash asks the same way). Unknown, or a failed answer, counts as no.
import { Fragment, useEffect, useState } from 'react'
import { Chip, RecordLink } from '@featherbase/shop-floor'
import { version } from '../../package.json'
import { REASON_TABLE, labelOf, type Reason } from './reasons'

const opens = new Map<string, Promise<boolean>>()
export function canOpenTable(table: string): Promise<boolean> {
  let answer = opens.get(table)
  if (!answer) {
    // the app's own Tables answer only a client that names the app's version (#1484), as every other read of them does
    const own = table.startsWith('forecasting.') ? { headers: { 'X-Featherbase-App-Version': `forecasting@${version}` } } : {}
    answer = fetch(`/api/table/${encodeURIComponent(table)}:meta`, { credentials: 'same-origin', ...own }).then(r => r.ok, () => false)
    opens.set(table, answer)
  }
  return answer
}
function useCanOpen(table: string): boolean {
  const [can, setCan] = useState(false)
  useEffect(() => { let live = true; void canOpenTable(table).then(ok => { if (live) setCan(ok) }); return () => { live = false } }, [table])
  return can
}

/** A store, by its short code (its Site row), with the words to show. */
export function StoreLink({ code, name }: { code?: string | null; name: string }) {
  const can = useCanOpen('Site')
  return code ? <RecordLink table="Site" rowId={code} name={name} canOpen={can} /> : <>{name}</>
}
/** A person on the org chart, by their Employee row. */
export function PersonLink({ id, name }: { id?: string | null; name: string }) {
  const can = useCanOpen('Employee')
  return id ? <RecordLink table="Employee" rowId={id} name={name} canOpen={can} /> : <>{name}</>
}

/** A change's reason, by its row id, named as the reasons Table names it now, a retired one included (#1484). It
 *  opens the reason's row, where its renames and its retirement are kept. */
export function ReasonLink({ code, reasons }: { code: string; reasons: Reason[] | null }) {
  const can = useCanOpen(REASON_TABLE)
  return <RecordLink table={REASON_TABLE} rowId={code} name={labelOf(reasons, code)} canOpen={can} />
}
/** A change's reasons as grey chips, each a link to its reason. */
export function ReasonChips({ codes, reasons }: { codes: string[]; reasons: Reason[] | null }) {
  return <>{codes.map(code => <Chip key={code} hue="grey" compact><ReasonLink code={code} reasons={reasons} /></Chip>)}</>
}
/** A change's reasons in a sentence or a cell, "Stock arriving, Price changed", each a link to its reason. */
export function ReasonList({ codes, reasons }: { codes: string[]; reasons: Reason[] | null }) {
  return <>{codes.map((code, i) => <Fragment key={code}>{i > 0 && ', '}<ReasonLink code={code} reasons={reasons} /></Fragment>)}</>
}

/** In-app navigation, as the app's own links do: the address changes and the page follows. */
const go = (href: string) => { history.pushState(null, '', href); window.dispatchEvent(new PopStateEvent('popstate')) }
/** A page title naming where it is, "ATK · Girls Bottoms · December 2026" (the design session, 28-Nov: the title is
 *  navigation, like a breadcrumb): the store opens the store's sections, the section opens its review; the rest is
 *  words. An administrator's view keeps naming the place in the address. */
export function PlaceTitle({ store, section, rest }: { store: string; section?: string | null; rest: string }) {
  const at = (q: Record<string, string>) => `?${new URLSearchParams(q)}`
  return (
    <>
      <RecordLink table="Site" rowId={store} name={store} href={at({ view: 'sections', store })} onNavigate={go} />
      {section && <>{' · '}<RecordLink table="Section" rowId={`${store}-${section}`} name={section} href={at({ view: 'section', store, section })} onNavigate={go} /></>}
      {' · '}{rest}
    </>
  )
}
