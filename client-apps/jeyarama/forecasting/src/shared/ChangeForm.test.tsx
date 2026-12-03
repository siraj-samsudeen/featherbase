// #1511: a Team Leader's answer says what the Store Manager decided on the change it sent. Rendered to markup (no
// browser); what the loader reads is tested in teamLeader/live.test.ts.
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Line } from './model'
import type { Answer } from './review'
import { ChangeForm } from './ChangeForm'

// the kit's Notice draws a lucide icon, which reads a React context the markup render here does not share
vi.mock('@featherbase/shop-floor', async original => ({ ...(await original<object>()), Notice: ({ children }: { children: unknown }) => <div>{children as never}</div> }))

const l = { rowId: 'L-Capri', name: 'Girls Capri', fc: 108_000, fq: 954 } as unknown as Line
const month = { name: 'December', label: 'December 2026', days: 31, year: 2026 }
const text = (html: string) => html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const shown = (answer: Answer) => text(renderToStaticMarkup(<ChangeForm l={l} answer={answer} month={month} onPropose={() => {}} />))
const sent: Answer = { status: 'change_proposed', value: 85_000, reasons: [], note: 'test' }

describe("the Team Leader's answer (#1511)", () => {
  it('waiting: says it was sent, and offers Change', () => {
    const html = shown(sent)
    expect(html).toContain('You proposed ₹85,000 (751 pcs) to your Store Manager.')
    expect(html).toContain('Change')
  })
  it('approved: says who approved it, and offers no Change (the decision is final)', () => {
    const html = shown({ ...sent, decision: { state: 'approved', by: 'Zainulabudeen K S' } })
    expect(html).toContain('You proposed ₹85,000 (751 pcs) to your Store Manager.')
    expect(html).toContain('Zainulabudeen K S approved it.')
    expect(html).not.toMatch(/>Change</)
  })
  it("approved with the Store Manager's own number: says both numbers", () => {
    const html = shown({ ...sent, decision: { state: 'replaced', by: 'Zainulabudeen K S', value: 95_000 } })
    expect(html).toContain('Zainulabudeen K S approved it with their own number, ₹95,000 (839 pcs).')
    expect(html).not.toMatch(/>Change</)
  })
  it('sent back: says why, and offers to propose again', () => {
    const html = shown({ ...sent, decision: { state: 'sent_back', by: 'Zainulabudeen K S', note: 'Stock is coming' } })
    expect(html).toContain('Zainulabudeen K S sent it back: “Stock is coming”. Feather Forecast stands.')
    expect(html).toContain('Propose again')
  })
  it('names the Store Manager in general when who decided cannot be read', () => {
    expect(shown({ ...sent, decision: { state: 'approved' } })).toContain('Your Store Manager approved it.')
    expect(shown({ ...sent, decision: { state: 'replaced' } })).toContain('Your Store Manager approved it with their own number.')
  })
})
