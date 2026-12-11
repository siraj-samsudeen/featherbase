import { THEMES, THEME_CHANGE_EVENT, paintTheme, type Theme } from '@featherbase/shop-floor/theme'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { ApiError, api } from './api'
import './style.css'

paintTheme('device')
window.addEventListener(THEME_CHANGE_EVENT, (event) => {
  const theme = (event as CustomEvent<{ theme: 'light' | 'dark' }>).detail?.theme
  if (theme === 'light' || theme === 'dark') paintTheme(theme)
})

const root = createRoot(document.getElementById('root')!)
async function boot() {
  try {
    const user = await api.get<{ row_id: string; theme: Theme }>('/api/whoami')
    paintTheme(THEMES.includes(user.theme) ? user.theme : 'device')
    root.render(<App />)
  } catch (error) {
    const next = `${location.pathname}${location.search}${location.hash}`
    if (error instanceof ApiError && error.status === 401) location.href = `/featherbase/login?next=${encodeURIComponent(next)}`
    else root.render(<main><h1>Admin</h1><p>Admin could not open.</p><a href="/featherbase/admin">Back to Featherbase</a></main>)
  }
}
void boot()
