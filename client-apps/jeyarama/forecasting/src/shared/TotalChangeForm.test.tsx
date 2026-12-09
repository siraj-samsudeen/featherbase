// #1509: the Change total form's first paint, and the new total a box's text asks for. Rendered to markup (no
// browser); the spread, the reasons by direction and the comment rule are tested where they live (totals.test.ts,
// reasons.test.ts, server.test.ts).
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Line } from './model'
import { TotalChangeForm, totalFrom } from './TotalChangeForm'

const L = (name: string, fc: number) => ({ rowId: `L-${name}`, name, store: 'LKS', category: 'Kurti', fc, ly: fc * 0.9, aop: fc * 1.2, r31: fc }) as unknown as Line
const lines = [L('Cotton Kurti', 600_000), L('Silk Kurti', 400_000)]
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('the Change total form (#1509)', () => {
  it('takes a total in lakh or a change in % on Feather Forecast, never below nothing', () => {
    expect(totalFrom('115.50', 1_000_000)).toBe(11_550_000)
    expect(totalFrom('-5%', 1_000_000)).toBe(950_000)
    expect(totalFrom('−5', 1_000_000)).toBe(950_000)
    expect(totalFrom('10%', 1_000_000)).toBe(1_100_000)
    expect(totalFrom('-150%', 1_000_000)).toBeNull()
    expect(totalFrom('abc', 1_000_000)).toBeNull()
  })
  it("opens on #1500's parts: the hint, valued quick picks, a preview of every line, a kept line marked kept", () => {
    const html = text(renderToStaticMarkup(<TotalChangeForm path={[['Store', 'LKS'], ['Category', 'Kurti']]} lines={lines}
      finalOf={l => (l.name === 'Silk Kurti' ? 450_000 : l.fc)} hrefFor={() => '#'} onSave={async () => {}} onCancel={() => {}} />))
    expect(html).toContain('Change the total · Store LKS · Category Kurti')
    expect(html).toContain('Type the amount in lakh, like 115.50 · or a change, like 10% or −5%')
    expect(html).toMatch(/Last year ₹9\.00 L/)
    expect(html).toMatch(/AOP ₹12\.00 L/)
    expect(html).toMatch(/−10% ₹9\.00 L/)
    expect(html).toMatch(/\+10% ₹11\.00 L/)
    expect(html).toContain('Cotton Kurti')
    expect(html).toContain('kept')
    expect(html).toContain('Set the new total.')
  })
  it("reads a level in the page's own words (My Section: LOB, Main Category)", () => {
    const html = text(renderToStaticMarkup(<TotalChangeForm path={[['Store', 'LKS'], ['Section', 'Sarees'], ['Subdivision', 'Womenswear']]} lines={lines}
      finalOf={l => l.fc} hrefFor={() => '#'} wordFor={lv => (lv === 'Subdivision' ? 'Main Category' : lv)} onSave={async () => {}} onCancel={() => {}} />))
    expect(html).toContain('Change the total · Store LKS · Section Sarees · Main Category Womenswear')
    expect(html).toContain('Main Category total')
    expect(html).not.toContain('Subdivision')
  })
})
