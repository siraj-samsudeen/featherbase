import { Card, RecordPagesProvider } from '@featherbase/shop-floor'
import { useSidebarRows } from '@featherbase/shop-floor/sidebar'
import { createElement, useEffect, useState } from 'react'
import { PAGES, pageForTable, pageHref } from './pages'
import { RowForm } from './RowForm'
import { TableList } from './TableList'

function readRoute() {
  const hash = new URLSearchParams(location.hash.slice(1))
  return { page: PAGES.find(page => page.id === hash.get('page')), row: hash.get('row') }
}

export function App() {
  const [route, setRoute] = useState(readRoute)
  useEffect(() => {
    const change = () => { setRoute(readRoute()); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  // The rows are declared in featherbase.json; this marks the one open.
  useSidebarRows({ current: route.page ? pageHref(route.page) : '', sections: [] })

  // This app's records open on its own pages, never in the Featherbase Admin.
  const pageFor = (table: string, rowId: string) => {
    const page = pageForTable(table)
    return page && pageHref(page, rowId)
  }

  return <RecordPagesProvider pageFor={pageFor}>
    <div className="admin-shell">
      {createElement('featherbase-sidebar', { 'aria-label': 'Admin pages' })}
      <main className="admin-main">
        {!route.page && <Home />}
        {route.page && !route.row && <TableList key={route.page.id} page={route.page} />}
        {route.page && route.row && <RowForm key={`${route.page.id}:${route.row}`} page={route.page} rowId={route.row} />}
      </main>
    </div>
  </RecordPagesProvider>
}

function Home() {
  return <>
    <header><h1 className="text-2xl font-bold">Admin</h1><p className="text-ink-muted">Company assets and subscriptions.</p></header>
    <div className="grid gap-3 md:grid-cols-2">
      {PAGES.map(page => <Card key={page.id}>
        <a className="text-base font-semibold text-action" href={pageHref(page)}>{page.title}</a>
        <p className="mt-1 text-sm text-ink-muted">{page.summary}</p>
      </Card>)}
    </div>
  </>
}
