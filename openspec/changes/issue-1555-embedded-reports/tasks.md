## 1. Slice 1: a reader's reach becomes a report's filters

- [ ] 1.1 Scenario tests for `embedded-reports`, bound, with made-up branches and product lines
- [ ] 1.2 The mapping in the platform server: four shapes, refusals, prefix shortening
- [ ] 1.3 The read context hands each read `reports`, bound to the reader's places
- [ ] 1.4 Dash's reads use it; `dive-filters.ts` and `reach-prefixes.ts` are deleted; a version step, code only
- [ ] 1.5 Dash's unit tests and platform tests pass with what they expect unchanged

## 2. Slice 2: report rows and the reads that list and open them

- [ ] 2.1 The manifest declares an app's reports: its Table, the column map, the two scope keys, the engine (D2, D3)
- [ ] 2.2 The engine interface and the Dive engine: open, what a report reads, what can be added (D4)
- [ ] 2.3 The platform's reads: a reader's reports, the choices one takes, open one, with the Access Log row
- [ ] 2.4 Dash declares its reports; its report reads are deleted

## 3. Slice 3: the report page

- [ ] 3.1 UI route: mockups with the look kit, a numbered checklist in the issue
- [ ] 3.2 The page in Shop Floor: the report, its choices, a plain reason when it cannot open, one retry of a slow report
- [ ] 3.3 Dash's page is the platform's; its page code is deleted

## 4. Slice 4: giving reports

- [ ] 4.1 The owner decides D7
- [ ] 4.2 Give to a person, a role, a job, a bundle; who has what and why
- [ ] 4.3 Dash's Report access page and its server rules are deleted

## 5. Slice 5: adding a report

- [ ] 5.1 Pick one from the engine, see what each person will see, add it
- [ ] 5.2 Dash's Add a Dive is deleted

## 6. Ship

- [ ] 6.1 `dash-reports` and `report-access` promises moved into `embedded-reports`, unchanged
- [ ] 6.2 Sync and archive the change
