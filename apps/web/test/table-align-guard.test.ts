// #1501 (AGENTS.md § UI rules, docs/design/look-and-relationships-spec.md): table columns declare a kind, and
// alignment, digits and format come from it (shop-floor's TableLook.tsx). No screen sets text-align on a table
// cell or header by hand. This guard reads source, like record-links-guard.test.ts: it counts, per file, the
// alignment set by hand on a th, td, thead or tr — a text-left/right/center class or textAlign in a .tsx, a
// text-align rule on th/td/tr in a .css. The counts below may only go down, and no other file may gain one.
// A cell spanning the table (colSpan: an empty-state message) is not a column's cell and is not counted.
import { existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from 'vitest'

const ROOT = join(__dirname, '../../..')

/** A client's apps may have left for their own repository (#1570): its files are then neither listed nor expected. */
const here = (file: string) => existsSync(join(ROOT, file))
const clientHere = (file: string) => !file.startsWith('client-apps/') || existsSync(join(ROOT, ...file.split('/').slice(0, 2)))
const ALIGN = /\btext-(left|right|center)\b|textAlign/g

/** The one shared rule (a th starts where text does) lives here. */
const HOME = 'packages/shop-floor/src/styles.css'

/** Hand-set alignment still there on 02-Dec-2026, when column kinds arrived. Lower a count when a file converts. */
const ALLOWED: Record<string, number> = {
  'client-apps/jeyarama/dash/src/my-store-page.tsx': 4,
  'client-apps/jeyarama/equipment/src/style.css': 2,
  // the category head's store map: a matrix of coloured cells under store codes, not a table of values
  'client-apps/jeyarama/forecasting/src/categoryHead/categoryHead.css': 2,
  // the line panel's small tables (Price Bands, how it was built): numbers right, the first column left
  'client-apps/jeyarama/forecasting/src/shared/forecasting.css': 2,
  // The Grid (#1282) is a matrix of steppable pills under tilted names, not a table of values.
  'packages/shop-floor/src/Grid.tsx': 2,
}

/** Alignment set by hand inside the opening tags of th, td, thead and tr. */
export function tsxCount(src: string): number {
  let count = 0
  const open = /<(th|td|thead|tr)(?=[\s>])/g
  for (let m = open.exec(src); m; m = open.exec(src)) {
    let i = m.index + m[0].length
    for (let depth = 0; i < src.length; i++) {
      const ch = src[i]
      if (ch === '{') depth++
      else if (ch === '}') depth--
      else if (ch === '>' && depth === 0 && src[i - 1] !== '=') break
    }
    const tag = src.slice(m.index, i)
    if (!/\bcolSpan=/.test(tag)) count += tag.match(ALIGN)?.length ?? 0
  }
  return count
}

/** text-align in a CSS rule whose selector names a th, td, thead or tr. */
export function cssCount(src: string): number {
  let count = 0
  for (const [, selector, body] of src.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (/(^|[\s>+~,(])(th|td|tr|thead)(?![-\w])/.test(selector!)) count += body!.match(/text-align/g)?.length ?? 0
  return count
}

function counts(): Map<string, number> {
  const listed = execFileSync('git', ['ls-files', 'apps/web/src', 'client-apps', 'packages/shop-floor/src'], { cwd: ROOT, encoding: 'utf8' })
  const found = new Map<string, number>()
  for (const file of listed.split('\n').filter(here)) {
    if (file === HOME || /\.(test|stories)\.tsx?$/.test(file)) continue
    const count = file.endsWith('.tsx') ? tsxCount(readFileSync(join(ROOT, file), 'utf8'))
      : file.endsWith('.css') ? cssCount(readFileSync(join(ROOT, file), 'utf8')) : 0
    if (count) found.set(file, count)
  }
  return found
}

test('the guard sees alignment set by hand on a cell, and not on a message spanning the table', () => {
  expect(tsxCount('<td className="px-3 text-right">1</td><th\n  className={`a ${x ? "text-center" : ""}`}>')).toBe(2)
  expect(tsxCount('<td colSpan={3} className="text-center">No rows</td><td className={cellClasses({ kind })}>')).toBe(0)
  expect(tsxCount('<tr onClick={() => go()} className="text-left">')).toBe(1)
  expect(cssCount('.t > * > tr > td { text-align: right } .note { text-align: center }')).toBe(1)
})

test('no screen sets a table cell’s alignment by hand: columns declare a kind (TableLook.tsx)', () => {
  const grown: string[] = []
  for (const [file, found] of counts())
    if (found > (ALLOWED[file] ?? 0)) grown.push(`${file}: ${found} hand-set alignment(s), ${ALLOWED[file] ?? 0} allowed — give the column a kind (headCellClasses/cellClasses/columnAlignClasses)`)
  expect(grown).toEqual([])
})

test('a file converted to column kinds has its allowance lowered, so the count only goes down', () => {
  const found = counts()
  const stale = Object.entries(ALLOWED).filter(([file]) => clientHere(file)).filter(([file, allowed]) => (found.get(file) ?? 0) < allowed)
    .map(([file, allowed]) => `${file}: ${found.get(file) ?? 0} now, ${allowed} allowed — lower it`)
  expect(stale).toEqual([])
})
