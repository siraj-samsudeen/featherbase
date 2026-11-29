import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createMemoryHistory, createRootRoute, createRouter } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { StandInLine } from '../components/StandInLine'
import { TopBar } from '../components/TopBar'
import { ApiError, getSessionUser } from '../lib/api'
import { warmFrame } from '../lib/frame-memory'
import { BarAddressContext, useDocumentAddress } from '../lib/bar-address'
import { paintSavedTheme } from '../lib/theme'
import { ThemeChoiceProvider } from '../lib/theme-choice'
import { APP_ACCENT_ATTRIBUTE, APP_THEME_ATTRIBUTE, THEME_CHANGE_EVENT, paintOnto } from '@featherbase/shop-floor/theme'
import platformCss from '../index.css?inline'
import { shadowCss } from './style'

// #650 (design D3): the shared top bar over an installed app's own page. The
// served document carries `<featherbase-bar data-app data-title>` first in its
// body (apps/server/src/runtime-shell.ts); this draws the real TopBar into
// that host's shadow root, so the bar is the same component as on every other
// page, and the app's document, styles and navigation stay the app's own:
//
// - styles live in the shadow root, and the theme is painted on the bar's own
//   root, never on the app's <html data-theme>; the app is told the painted
//   theme as `data-featherbase-theme` on its root and the
//   `featherbase:theme-change` event (@featherbase/shop-floor/theme, #668);
// - the bar's router is a private one in memory: it never reads or rewrites
//   the app's address or history state. Its only route is the bar, so every
//   navigation from the bar (Sign-in methods, Log out, Open Admin) leaves the
//   app's page for a full platform page;
// - a bar control keeps its value in the document's own address and announces
//   each choice (lib/bar-address.ts);
// - under the bar, one line says so when the page received stand-in rows
//   (#1409; components/StandInLine.tsx);
// - the bar's height is published on the app's root as
//   `--featherbase-bar-height`, for an app that pins something to the top of
//   the window below the bar.

const BAR_HEIGHT_VARIABLE = '--featherbase-bar-height'

interface Options {
  /** Load a platform page in full (tests watch it instead). */
  leave?: (href: string) => void
}

export function mountBar(host: HTMLElement, { leave = (href) => window.location.assign(href) }: Options = {}) {
  const app = { name: host.dataset.app ?? '', title: host.dataset.title || host.dataset.app || '' }
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = shadowCss(platformCss)
  const root = document.createElement('div')
  root.dataset.testid = 'bar-theme-root'
  root.className = 'font-sans text-ink'
  // #941 (ADR 0019): the app's accent, from the host the server wrote, goes on
  // the element that carries the painted theme, so the accent's dark block
  // (both attributes on one element) matches after a theme switch.
  if (host.dataset.accent) root.setAttribute(APP_ACCENT_ATTRIBUTE, host.dataset.accent)
  shadow.replaceChildren(style, root)
  paintOnto(root)
  paintSavedTheme()
  // #1260: the bar is first in the app's <head>, so while the document is
  // still loading it runs before the app's own module scripts, and the first
  // announcement above comes before the app listens. Say the painted theme
  // again once they have run: DOMContentLoaded fires after every module script.
  const repeatTheme = () => {
    const theme = document.documentElement.getAttribute(APP_THEME_ATTRIBUTE)
    if (theme === 'light' || theme === 'dark')
      window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: { theme } }))
  }
  if (document.readyState !== 'complete') document.addEventListener('DOMContentLoaded', repeatTheme, { once: true })

  const history = createMemoryHistory({ initialEntries: ['/'] })
  history.push = (href) => leave(href)
  const router = createRouter({ routeTree: createRootRoute({ component: () => <Bar app={app} /> }), history })
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: (failures, error) => !(error instanceof ApiError && error.status < 500) && failures < 2 },
    },
  })
  // #1385 (slice 5): the frame draws what this tab last showed, at once, and the server's answers replace it.
  const forgetWarmth = warmFrame(queryClient, getSessionUser()?.row_id)
  const reactRoot = createRoot(root)
  reactRoot.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )

  const observer = typeof ResizeObserver === 'function'
    ? new ResizeObserver(([entry]) => {
        document.documentElement.style.setProperty(BAR_HEIGHT_VARIABLE, `${Math.round(entry.contentRect.height)}px`)
      })
    : undefined
  observer?.observe(host)

  return {
    unmount() {
      document.removeEventListener('DOMContentLoaded', repeatTheme)
      observer?.disconnect()
      forgetWarmth()
      reactRoot.unmount()
    },
  }
}

function Bar({ app }: { app: { name: string; title: string } }) {
  const address = useDocumentAddress()
  return (
    <BarAddressContext.Provider value={address}>
      <ThemeChoiceProvider>
        <TopBar app={app} />
        {/* #1409: under the bar, when the app's page received stand-in rows. */}
        <StandInLine pathname={address.pathname} />
      </ThemeChoiceProvider>
    </BarAddressContext.Provider>
  )
}
