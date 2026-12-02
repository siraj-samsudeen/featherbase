## 1. One label from the platform

- [ ] 1.1 `/api/acting_marks` answers named Link-to-Person columns too (`columns`), with person labels
- [ ] 1.2 `PersonLabel` takes `acting`; the mark reads " · by <tester> (acting)" with its hover words
- [ ] 1.3 The marks hook moves to shop-floor; the Admin uses it and the shared label
- [ ] 1.4 Admin gaps: form bookkeeping line, retired notice, phone and card lists, home activity

## 2. Forecasting names people by Person

- [ ] 2.1 Drop `proposed_by`, `reviewer`, `explained_by`, `asked_by`; `decided_by`, `asked_of`, `answered_by` become Links to Person filled by the server
- [ ] 2.2 `reviewer()` acts only as the signed-in person; rules compare ids; no admin-by-name path
- [ ] 2.3 Every screen that names a person uses the shared label with the mark
- [ ] 2.4 Version step and upgrade test

## 3. Undo retires and puts grids back

- [ ] 3.1 Each change's before and after hold the row's grid rows
- [ ] 3.2 Undo retires a row the session made, through the Table's hooks with `ctx.undo`
- [ ] 3.3 Undo puts a changed row's grid rows back
- [ ] 3.4 Forecasting accepts a retire only from an Undo
- [ ] 3.5 Summary counts retired and put back

## 4. Ship

- [ ] 4.1 Every test.yml job and both typechecks; push to main
- [ ] 4.2 Staging walk-through; archive the change
