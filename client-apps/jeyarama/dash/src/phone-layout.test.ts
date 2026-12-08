import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// On a phone (375 px) the report is the whole screen: the Dive's frame runs from under the header
// to the bottom of the window, with no dark gap below it (it used to stop at 70vh, 568 of 812 px,
// so the Dive scrolled inside a short box). The header row stays one compact line.
const css = readFileSync(join(import.meta.dirname, 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** The declarations for one selector inside the phone block (`@media (max-width: 640px)`). */
function phoneRule(selector: string): string {
  const block = css.match(/@media \(max-width: 640px\) \{([\s\S]*?)\n\}/)?.[1] ?? ''
  const rule = [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, s]) => s.split(',').some(part => part.trim() === selector))
  return rule?.[2] ?? ''
}

describe('Dash on a phone', () => {
  it('the page is at least as tall as the window under the bar, so the report fills it', () => {
    expect(phoneRule('.fd-page')).toMatch(/min-height:\s*calc\(100dvh - var\(--featherbase-bar-height, 48px\)\)/)
  })

  it('the frame takes the room left, not 70% of the window', () => {
    expect(phoneRule('.fd-frame')).toMatch(/min-height:\s*0/)
  })

  it('the report runs to the screen edges: no card border or rounding eats the width', () => {
    expect(phoneRule('.fd-frame')).toMatch(/border-radius:\s*0/)
  })

  it('"Report an issue" is a compact button, not a full-height row', () => {
    expect(phoneRule('.fd-report-issue')).toMatch(/min-height:\s*32px/)
  })
})
