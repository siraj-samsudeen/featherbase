## Why

Siraj, reviewing #1385 (29-Nov-2026), asked for the review's suggestions in one batch: the command bar should open a
page inside an app, not only the app ("yes i want this absolutely"); switching apps should not look like the whole
page redrawing (his choice: keep pages separate, hold the frame still); and the open row, counts, long lists, rows
by role and the app developer's experience were to be fixed as the review proposed.

## What Changes

- The command bar lists each row an app declares in its sidebar, its nested rows too, as a page of that app
  ("Tasker — My Work"), from any page; on an app's page also the rows that page gives its sidebar.
- A runtime row with a declared row's `id` takes that row's place, with its count and children. Tasker declares
  its fixed pages.
- A declared row may name some of the app's own roles; the catalog leaves it out for anyone holding none.
- The open row on an app's page wears the app's own colour (the white tile, in the accent's action colour).
- A count of zero is not drawn.
- An item's nested rows show eight and the open one, then Show More.
- The tab remembers what the frame last showed (whoami, the catalog, each app's rows) in sessionStorage, so the next
  page's frame draws them before the server answers; signing out forgets them.
- Every Featherbase page opts in to the browser's cross-page view transition, and the sidebar carries one name on
  every page, so moving between apps the sidebar holds still.
- An app that declares sections and gives a runtime section of another id is warned once in the console.

## Impact

`packages/shared/src/app-sidebar.ts`, `apps/server/src/{command-destinations,runtime-packages,runtime-shell}.ts`,
`apps/web/src/components/{CommandPalette,TopBar,SidebarSections,AppSidebarSections,SidebarAside}.tsx`,
`apps/web/src/lib/frame-memory.ts`, `apps/web/src/bar/{mount,sidebar}.tsx`, `apps/web/src/main.tsx`,
`apps/web/index.html`, `example-apps/tasker/featherbase.json`.
