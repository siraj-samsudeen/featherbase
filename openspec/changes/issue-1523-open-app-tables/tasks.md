## 1. Rename and delete

- [ ] 1.1 Scenario test "A renamed master table keeps another app's links" (red), then one `renameTable` for Admin and upgrades: an app's table keeps its prefix, links from other apps follow, any app's ledger follows
- [ ] 1.2 Scenario test "A corrected plant keeps its correction and history" still green; rename of a table a classic installed app lists
- [ ] 1.3 Scenario test "The app stays installed without the deleted table" (red), then `deleteTable` without the owner checks; the ledger drops the table

## 2. Differences

- [ ] 2.1 Scenario test "A renamed table shows in the next preview" (red), then the preview's `differences`, also in a refused preview's message

## 3. Another app's tables

- [ ] 3.1 Scenario tests "An action renames a site in another app's table" and "A person who may only read sites is refused" (red), then the manifest check and `callerDocuments` allow another app's declared tables; hand over, readers and delete lose the owned-rows check
- [ ] 3.2 Base tables an administrator links may be another app's

## 4. Upgrades

- [ ] 4.1 Scenario test "A rule for everyone shows before it applies" (red), then `checkUpgradeDeclarations` grants every added rule
- [ ] 4.2 Scenario test "A job's new right to disable people is listed" (red), then `planJobChanges` lists gains; applying records them

## 5. Finish

- [ ] 5.1 Update the tests that pinned the old refusals; fast checks; verify over HTTP on a running server
- [ ] 5.2 Sync and archive the change
