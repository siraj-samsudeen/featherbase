// #650 (design D3): an installed app's entry document gets the platform's
// shared top bar. The server adds only a host element, first in the body, and
// the platform's bar script; the bar itself is drawn in the browser by the
// web app's bar bundle, never by app code (ADR 0011).
import { describe, expect, test } from 'vitest'
import { composeRuntimeShell } from '../src/runtime-shell'

const app = { name: 'notes', title: 'Notes' }

describe("an app's entry document", () => {
  test("the bar's host is the body's first element and names the app", () => {
    const html = composeRuntimeShell('<html><head></head><body class="x"><main>app</main></body></html>', app)
    expect(html).toContain('<body class="x"><featherbase-bar data-app="notes" data-title="Notes"></featherbase-bar><main>app</main>')
  })

  test("the app's title is escaped in the host", () => {
    const html = composeRuntimeShell('<body></body>', { name: 'notes', title: `Notes & "<O'Brien>"` })
    expect(html).toContain('data-title="Notes &amp; &quot;&lt;O&#39;Brien&gt;&quot;"')
  })

  // #1260: the bar bundle also waits out a deploy's gap for the page's
  // requests, so it must run before the app's own scripts: module scripts run
  // in document order, and an app's first reads went out unwrapped (verifier).
  test("the platform's bar script is a module first in the head, before the app's own scripts", () => {
    const html = composeRuntimeShell('<html><head lang="x"><title>t</title><script type="module" src="/notes/assets/app.js"></script></head><body></body></html>', app)
    expect(html).toContain('<head lang="x"><script type="module" src="/featherbase/bar.js"></script><style data-featherbase-transition>@view-transition{navigation:auto}</style><title>t</title><script type="module" src="/notes/assets/app.js"></script></head>')
  })

  test('a document without head or body still gets the script and the host first', () => {
    const html = composeRuntimeShell('<main>bare</main>', app)
    expect(html).toBe('<script type="module" src="/featherbase/bar.js"></script><style data-featherbase-transition>@view-transition{navigation:auto}</style><featherbase-bar data-app="notes" data-title="Notes"></featherbase-bar><main>bare</main>')
  })

  test('a document with a head but no body gets the host right after the script', () => {
    const html = composeRuntimeShell('<head><title>t</title></head><main>x</main>', app)
    expect(html).toBe('<head><script type="module" src="/featherbase/bar.js"></script><style data-featherbase-transition>@view-transition{navigation:auto}</style><featherbase-bar data-app="notes" data-title="Notes"></featherbase-bar><title>t</title></head><main>x</main>')
  })

  // #1385 (slice 5, the owner's choice A): moving between Featherbase pages (an app, another app, the Admin) is a
  // cross-page view transition, so the frame holds still while the page changes. Both pages must opt in.
  test("the app's page opts in to the platform's cross-page view transition", () => {
    const html = composeRuntimeShell('<html><head></head><body></body></html>', app)
    expect(html).toContain('<head><script type="module" src="/featherbase/bar.js"></script><style data-featherbase-transition>@view-transition{navigation:auto}</style></head>')
  })

  test("the old runtime-shell header is gone", () => {
    const html = composeRuntimeShell('<html><head></head><body></body></html>', app)
    expect(html).not.toMatch(/runtime-shell|<select|Switch application/)
  })

  // #380 task 4.4: the bar draws an app's phone tabs, which a page laid out
  // 980px wide (no viewport of its own) would never show.
  test("a page of an app with tabs and no viewport of its own gets the device's width, once", () => {
    const bare = composeRuntimeShell('<html><head><title>n</title></head><body></body></html>', { ...app, tabs: true })
    expect(bare).toContain('<head><meta name="viewport" content="width=device-width, initial-scale=1"><script type="module"')
    const own = composeRuntimeShell('<html><head><meta name="viewport" content="width=500"></head><body></body></html>', { ...app, tabs: true })
    expect(own.match(/name="viewport"/g)).toHaveLength(1)
    // No tabs, no change to the app's document beyond the bar.
    expect(composeRuntimeShell('<html><head></head><body></body></html>', app)).not.toContain('viewport')
  })

  // #941 (design D2): the app's accent is on the document from its first
  // frame, and on the bar's host so the bar can carry it into its shadow root.
  test("an app's accent is on the document's html", () => {
    const html = composeRuntimeShell('<!doctype html><html lang="en"><head></head><body></body></html>', { ...app, accent: 'green' })
    expect(html).toContain('<html lang="en" data-featherbase-accent="green">')
  })

  test("an app's accent is on the bar's host", () => {
    const html = composeRuntimeShell('<html><head></head><body></body></html>', { ...app, accent: 'green' })
    expect(html).toContain('<featherbase-bar data-app="notes" data-title="Notes" data-accent="green"></featherbase-bar>')
  })

  test('a document without an html tag gets the accent on the bar host only', () => {
    const html = composeRuntimeShell('<main>bare</main>', { ...app, accent: 'green' })
    expect(html).toBe('<script type="module" src="/featherbase/bar.js"></script><style data-featherbase-transition>@view-transition{navigation:auto}</style><featherbase-bar data-app="notes" data-title="Notes" data-accent="green"></featherbase-bar><main>bare</main>')
  })

  test('an app with no accent, or the default one, carries no accent', () => {
    for (const accent of [undefined, 'blue']) {
      const html = composeRuntimeShell('<html><head></head><body></body></html>', { ...app, accent })
      expect(html, String(accent)).not.toMatch(/accent/)
    }
  })
})

describe('an image source set', () => {
  test('ending in a comma and spaces roots each candidate and keeps the rest', () => {
    const html = composeRuntimeShell('<body><img srcset="small.png 1x, large.png 2x, "></body>', app)
    expect(html).toContain('srcset="/notes/small.png 1x, /notes/large.png 2x, "')
  })
})
