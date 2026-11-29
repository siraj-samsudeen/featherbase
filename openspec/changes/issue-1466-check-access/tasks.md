## 1. Scenario tests

- [x] 1.1 Bind every access-check scenario (`apps/server/test/scenarios/access-check.test.ts` for what the check answers, `apps/web/test/scenarios/access-check.test.tsx` for the screens)

## 2. Platform

- [x] 2.1 The list's WHERE is also returned in its parts (base, grant, row rule, Data Scope, app policy), so a check counts with the very conditions a list uses
- [x] 2.2 One System-Manager-only read of one person's access to one Table, `GET /api/access/check`: steps, counts and reasons, never a row; each count bounded in time
- [x] 2.3 A rule tried for one read without being stored, and `GET /api/table_def/<table>/access/preview`: what the rule as chosen gives a few of the people who reach the Table

## 3. The screens

- [x] 3.1 "Check access" at `access/check`: a person picker and a Table picker, the address carrying both; the steps, the stopping step, the result line, and View as when the viewer may
- [x] 3.2 A Table's Access page: section 4 "What this gives, today" and "Check a person"
- [x] 3.3 A person's page links each Table to the check; the sidebar's Access group gains "Check access"

## 4. Proof

- [x] 4.1 The check and section 4 driven in a browser on a local instance with made-up data; screenshots in `docs/design/access-screens/built/`
- [x] 4.4 The verifier's second round: all the counts of one answer share about two seconds and run side by side; a grant for their own rows is not read as every row at the rule; whoever gave, set or limited is a link, and a place names the rows it is where the Table links to them; a person who shares their name is told apart (the picker's chosen value too); section 4 is counted again after a save and its note on System Managers is true to the app's policy
- [ ] 4.2 An independent verifier checks the issue's numbered checklist against the real screens
- [ ] 4.3 A code review of the two new server reads
