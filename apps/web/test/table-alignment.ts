// #1501: how a drawn table's columns are aligned, read from the classes on its header and cells. A th with no
// alignment class starts where text does (shop-floor's styles.css), as a td does.

export type Alignment = 'left' | 'right' | 'center'

const alignmentOf = (el: Element): Alignment => {
  const classes = el.className.toString()
  return /(^|\s)text-right(\s|$)/.test(classes) ? 'right' : /(^|\s)text-center(\s|$)/.test(classes) ? 'center' : 'left'
}

/**
 * Each column's header alignment and the distinct alignments of its cells, over the rows whose cells each
 * fill one column (a total row too; a message spanning the table is not a column's cell).
 */
export function columnAlignments(table: HTMLTableElement): { header: Alignment; cells: Alignment[] }[] {
  const headRow = table.tHead!.rows[table.tHead!.rows.length - 1]!
  const heads = Array.from(headRow.cells)
  const bodyRows = Array.from(table.tBodies).flatMap((b) => Array.from(b.rows)).filter((r) => r.cells.length === heads.length)
  return heads.map((head, i) => ({
    header: alignmentOf(head),
    cells: [...new Set(bodyRows.map((r) => alignmentOf(r.cells[i]!)))],
  }))
}
