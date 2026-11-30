import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// Dash's page scrolls as one: the window. Shop Floor makes html and body the window's height, so an
// overflow of hidden, auto or scroll on either (overflow-x: hidden included, as it turns the other
// axis into auto) makes body a second scroll box. Anything absolute with no positioned ancestor
// (an sr-only legend, a select's chevron) is then placed below that box and stretches the window:
// the page scrolls past its end into a blank area (Your sections, Add subcategories). `clip`
// trims sideways overflow without making a scroll box.
const css = readFileSync(join(import.meta.dirname, 'style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('Dash style.css', () => {
  it('never makes html or body a scroll box', () => {
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
      .filter(([, selector]) => selector.split(',').some(part => /^\s*(html|body)\s*$/.test(part)))
      .flatMap(([, selector, body]) => [...body.matchAll(/overflow(?:-[xy])?\s*:\s*([^;]+)/g)]
        .filter(([, value]) => /\b(hidden|auto|scroll)\b/.test(value))
        .map(([declaration]) => `${selector.trim()} { ${declaration.trim()} }`))
    expect(rules).toEqual([])
  })
})
