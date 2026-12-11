import { createRoot } from 'react-dom/client'
import { AppStart } from '@featherbase/shop-floor/app-start'
import { followBarTheme } from '@featherbase/shop-floor/theme'
import { listCopy, readOp } from './api'
import { NO_PLACES } from './scoped'
import './style.css'

// The page takes the theme the person chose in the shared top bar; before it paints, the device's.
followBarTheme()

// How the app opens (#1419, #1454; Shop Floor's AppStart, #1557): on the read-only copies once an official Run is
// loaded; "No Run" when the copy is readable but empty; and, when the read is refused (no Forecasting Member role, or
// no place on the org chart), that they have no access, never a misleading "No Run" (Siraj, 28-Nov). Never the made-up
// data: a lapsed sign-in signs in again, anything else asks to try again.
createRoot(document.getElementById('root')!).render(
  <AppStart
    ready={async () => { await readOp('my_places'); return (await listCopy<{ run_id: string }>('forecasting.forecast_run', ['run_id'], [])).length ? 'open' : 'no-data' }}
    app={async () => (await import('./App')).ForecastingApp}
    refused={e => e instanceof Error && e.message.includes(NO_PLACES)}
    opening="Opening the month under review…"
    noData={{ title: 'No Run is loaded yet', body: "The forecast team loads each month's engine Run and who reviews it; the month opens here once it is loaded." }}
    noAccess={{ title: "You don't have access to forecasting data", body: 'Forecasting opens for the stores, sections and subcategories the org chart gives you, as Dash does. If your job on the org chart is missing or wrong, ask your Store Manager or HR to correct it.' }}
  />)
