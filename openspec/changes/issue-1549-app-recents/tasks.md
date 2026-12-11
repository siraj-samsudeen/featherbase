## 1. App pages and records are recent places (#1549)

- [ ] 1.1 An app's page, named by its open sidebar row, and a clicked record link are recorded by the bar; one entry per record. Verify `apps/web/test/app-recents.test.tsx`.
- [ ] 1.2 Recently Opened and Frequent for everyone on an app's page; no bell or Saved Views without the Admin. Verify `apps/web/test/app-sidebar-defaults.test.tsx`.
- [ ] 1.3 A recent place is offered only where the person may open it: no Admin address without the Admin, no page of an app they cannot open. Verify `apps/web/test/app-recents.test.tsx`.
- [ ] 1.4 An app's place opens from the Admin's sidebar and command bar with a full page load. Verify `apps/web/test/app-recents.test.tsx`.
- [ ] 1.5 Independent verifier, as two people: one who can use the Admin, one who cannot, against #1549's checklist on the real UI, with screenshots.
