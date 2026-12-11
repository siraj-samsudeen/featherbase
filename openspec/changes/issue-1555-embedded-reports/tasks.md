## 1. Slice 1: a reader's reach becomes a report's filters

- [x] 1.1 Scenario tests for `embedded-reports`, bound, with made-up branches and product lines
- [x] 1.2 The mapping in `shared`: four shapes, refusals, prefix shortening
- [x] 1.3 The read context hands each read `reports`, bound to the reader's places
- [x] 1.4 Dash's reads use it; `dive-filters.ts` keeps only the row's words; a version step, code only
- [x] 1.5 Dash's unit tests and platform tests pass with what they expect unchanged

## 2. Slice 2: the report engine

- [x] 2.1 Scenario tests: a report opens through its engine; a failure never shows a secret; no answer in time
- [x] 2.2 The engine interface and the Dive engine in `shared`; `reports.open` on the read's helper, with the read's secrets bound
- [x] 2.3 Dash's `openDive` uses it; its MotherDuck call, time limit and secret blanking are deleted; a version step, code only

## 3. Slice 3: giving reports

- [x] 3.1 Scenario tests: given to a person, a role, a group the app answers for; a bundle; an unclear grant; a group that sees every report
- [x] 3.2 The rule in `shared` (`reportsGiven`), and a test in Dash holding it equal to Dash's two rules on every row shape
- [x] 3.3 On the app SDK (#1550): Dash's server imports the rule through `@featherbase/app-sdk/reports`; `report-access.ts`'s two rules are deleted; version step 0.13.59
- [x] 3.3b The platform reads the app's grant rows with the app's reader (D10); Dash's own reader of them is deleted; version step 0.13.60
- [ ] 3.4 The manifest declares the grant Tables and the read that answers a person's groups (D7); Dash's Business Roles answer it
- [ ] 3.5 Give to a person, a role, a group, a bundle; remove; who has what and why; Dash's Report access server rules are deleted
- [ ] 3.6 The owner places Business Roles: platform or Master Data

## 4. Slice 4: report rows and the reads that list and open them

- [ ] 4.1 The manifest declares an app's reports: its Table, the column map, the two scope keys, the engine (D2, D3)
- [ ] 4.2 The platform's reads: a reader's reports, the choices one takes, open one, with the Access Log row
- [ ] 4.3 Dash declares its reports; its report reads and `dive-filters.ts` are deleted

## 5. Slice 5: the report page, then adding a report

- [ ] 5.1 UI route: mockups with the look kit, a numbered checklist in the issue
- [ ] 5.2 The page in Shop Floor: the report, its choices, a plain reason when it cannot open, one retry of a slow report
- [ ] 5.3 The engine's other two verbs; pick a report from the engine, see what each person will see, add it
- [ ] 5.4 Dash's page, Report access page and Add a Dive are deleted

## 6. Ship

- [ ] 6.1 `dash-reports` and `report-access` promises moved into `embedded-reports`, unchanged
- [ ] 6.2 Sync and archive the change
