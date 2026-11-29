## 1. Scenario tests

- [x] 1.1 Bind every scenario added to `view-as` (`apps/server/test/scenarios/view-as-made-clear.test.ts` for the counts and the refusal, `apps/web/test/scenarios/view-as-made-clear.test.tsx` for the bar, the list, the record and where viewing starts and ends)

## 2. Platform

- [x] 2.1 `GET /api/view_as/rows`: the rows of one Table the person viewed reads, and its total for a tester who may know it; Check access's own counts, within its one length of time; asked as the tester
- [x] 2.2 `GET /api/view_as/check`: the check of the person viewed on one Table, for a tester who is a System Manager; `GET /api/view_as/may`: whether a named person may be viewed
- [x] 2.3 The View as state names who is really signed in; a permission refused while viewing says View as is read-only

## 3. The screens

- [x] 3.1 The bar, as screen A4: who (a link), read-only, who is really signed in (a link), when it ends, Switch person, Exit
- [x] 3.2 Every list: "Showing N of M rows · Why?", and the check in place
- [x] 3.3 A record says View as is read-only
- [x] 3.4 View as from Check access and from "What a person can see"; Exit goes back to where the tester started

## 4. Proof

- [x] 4.1 Driven in a browser on a local instance with made-up data; screenshots in `docs/design/access-screens/built/`
- [ ] 4.2 An independent verifier checks the checklist against the real screens
- [ ] 4.3 A code review of the three new server reads
