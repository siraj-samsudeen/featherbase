## 1. Plan

- [ ] 1.1 ADR 0028: Act as; supersedes the view-as change's read-only decision

## 2. Server

- [ ] 2.1 Scenario tests (`apps/server/test/scenarios/act-as.test.ts`) and the write-path tests (`apps/server/test/act-as.test.ts`), red
- [ ] 2.2 Migration 0187: the session's mode and act session id; `act_as_change`
- [ ] 2.3 The grant: `viewAs.actRole`, `actAsActions`; mode, start, switch, exit, state, Access Log
- [ ] 2.4 The session check: which requests run as the person, as the tester, or are refused, in each mode
- [ ] 2.5 The save path: Tables closed to acting; the mark on every change and in history
- [ ] 2.6 Reads of the mark: Activity, Version, created by and last changed by
- [ ] 2.7 Notices and emails name the tester
- [ ] 2.8 The session's list of changes, and Undo, for its tester and a System Manager; the Access Log records the undo

## 3. Web

- [ ] 3.1 Scenario tests (`apps/web/test/scenarios/act-as.test.tsx`), red
- [ ] 3.2 One button, the picker, the bar in each mode
- [ ] 3.3 The acting mark in Activity, on a Version, on the form and in lists
- [ ] 3.4 The bar's count of changes and their list; Exit asks to show, undo or keep; the session on its Access Log rows

## 4. Dash

- [ ] 4.1 Act As Tester, its reads, the actions safe while acting, "Act as" on What a person sees; version step

## 5. Proof and hand-off

- [ ] 5.1 The 10 checklist points in the running app, screenshots in `docs/design/act-as/built/`
- [ ] 5.2 Archive
