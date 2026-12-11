import { THEMES, followBarTheme, paintTheme, type Theme } from '@featherbase/shop-floor/theme'
import { AppStart } from '@featherbase/shop-floor/app-start'
import { signedIn } from '@featherbase/shop-floor/app-client'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import './style.css'

followBarTheme()

// The page opens through Shop Floor's AppStart (#1557, #1561). A scanned label lands here before sign-in: AppStart
// signs the person in and comes back to the same asset.
let roles: string[] = []
createRoot(document.getElementById('root')!).render(
  <AppStart
    ready={async () => {
      const user = await signedIn<{ row_id: string; theme: Theme; roles: string[] }>()
      paintTheme(THEMES.includes(user.theme) ? user.theme : 'device')
      localStorage.setItem('fc_user', JSON.stringify(user))
      roles = user.roles ?? []
      return 'open'
    }}
    app={async () => {
      const { AssetsApp } = await import('./AssetsApp')
      const queries = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } } })
      return () => <QueryClientProvider client={queries}><AssetsApp roles={roles} /></QueryClientProvider>
    }}
    opening="Opening Assets…"
    noAccess={{ title: "You don't have access to Assets", body: 'Ask whoever looks after Featherbase here to add you.' }}
  />,
)
