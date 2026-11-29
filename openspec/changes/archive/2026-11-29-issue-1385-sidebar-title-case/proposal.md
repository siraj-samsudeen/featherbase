## Why

Siraj, reviewing #1385 slice 4 (29-Nov-2026): "Title case everything in Sidebar is good." Slice 4 drew the words an
app's data gives (a ticket type such as "Access request", a project's name) as given, so one sidebar mixed Title Case
headings with sentence-case rows.

## What Changes

- The shared sidebar renderer draws every section title and row label in Title Case, the words an app's data gives
  included, with "and" as "&", as the Admin's own groups already read.

## Impact

`apps/web/src/components/SidebarSections.tsx`; the packaged-app proofs that find a project row by name.
