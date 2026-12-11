## Why

The owner asked whether Recently Opened, Frequent and starred views work in every app by default.
A headless run of the real UI (#1549, 11-Dec-2026) shows every app draws them, but nothing opened
inside an app is recorded: only the Admin's layout records a visit, and only Admin addresses. So
every recent in an app is an Admin destination, Frequent never counts an app page, and someone
who cannot use the Admin gets no Recently Opened at all.

## What Changes

- On an app's page the platform's bar records the page, named by the app's sidebar row that is
  open, as a recent place: the row's words, the app's title, the row's address.
- A click on a record link that opens on the app's own page records the record, under the same
  identity the Admin uses, so a record has one entry and reopens where it was last opened.
- Recently Opened and Frequent are drawn on an app's page for everyone signed in. Someone who
  cannot use the Admin still gets no bell and no Saved Views.
- No app declares or changes anything.

Decided in the owner's absence by the manager session (11-Dec-2026), recorded on #1549. Saved
views opening the Admin list from an app, and pages no sidebar row names, are left as they are and
listed as open questions there.

## Capabilities

### Modified Capabilities

- `app-navigation`: the sidebar defaults, and what an app's page records.
