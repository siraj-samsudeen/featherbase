## 1. One label from the platform

- [x] 1.1 `POST /api/row_people` answers person columns (stamps and Link-to-Person) with labels and the mark
- [x] 1.2 `PersonLabel` takes `acting`; the mark reads " · by <tester> (acting)" with its hover words
- [x] 1.3 The Admin draws the shared mark (its marks hook stays in the Admin; apps use `RowPersonLabel` with `row_people`)
- [x] 1.4 Admin gaps: form bookkeeping line, retired notice, phone and card lists, home activity

## 2. Forecasting names people by Person

- [ ] 2.1 Drop `proposed_by`, `reviewer`, `explained_by`, `asked_by`; `decided_by`, `asked_of`, `answered_by` become Links to Person filled by the server
- [ ] 2.2 `reviewer()` acts only as the signed-in person; rules compare ids; no admin-by-name path
- [ ] 2.3 Every screen that names a person uses the shared label with the mark
- [ ] 2.4 Version step and upgrade test

## 3. Undo retires and puts grids back

- [x] 3.1 Each change's before and after hold the row's grid rows
- [x] 3.2 Undo retires a row the session made, through the Table's hooks with `ctx.undo`
- [x] 3.3 Undo puts a changed row's grid rows back
- [ ] 3.4 Forecasting accepts a retire only from an Undo
- [x] 3.5 Summary counts retired and put back

## 4. Ship

- [ ] 4.1 Every test.yml job and both typechecks; push to main
- [ ] 4.2 Staging walk-through; archive the change
