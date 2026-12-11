// At phone width the shared sidebar is a drawer that must open ABOVE the app's page, an embedded
// report (iframe) included. The drawer is position:fixed with a z-index inside the sidebar's
// shadow root; with a static host Chrome painted a later positioned report frame over it, so on
// dash.jeyarama.com at 375 px the report list opened underneath the Dive (JeyaramaGroup
// data-warehouse #5130, 08-Dec-2026). The host itself takes the layer in the drawer query.
import { describe, expect, test } from 'vitest'
import { FRAME_CSS } from '../src/bar/sidebar'
import { SIDEBAR_DRAWER_QUERY } from '../src/lib/sidebar-collapsed'

/** The declarations of `:host` inside the drawer media block. */
function drawerHost(): string {
  const start = FRAME_CSS.indexOf(`@media ${SIDEBAR_DRAWER_QUERY}`)
  const block = FRAME_CSS.slice(start)
  return block.match(/:host\s*\{([^}]*)\}/)?.[1] ?? ''
}

describe('the sidebar drawer at phone width', () => {
  test('the host is its own layer above the page, so the drawer covers the report', () => {
    const host = drawerHost()
    expect(host).toMatch(/position:\s*relative/)
    expect(host).toMatch(/z-index:\s*40/)
  })

  test('beside the page (wider than a phone) the host stays out of the stacking order', () => {
    const wide = FRAME_CSS.slice(0, FRAME_CSS.indexOf('@media'))
    expect(wide.match(/:host\s*\{([^}]*)\}/)?.[1]).toMatch(/position:static; z-index:auto/)
  })
})
