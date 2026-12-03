## 1. Declaration

- [x] 1.1 `rows` on an app Table's entry; `addRow`, `alterRow` and `retireRow` steps, each replaying both ways (`runtime-migrations.ts`)
- [x] 1.2 Refuse rows on another app's, a platform, a sub or scope-deciding Table, or one that names its own rows; refuse unknown, standard or many-valued columns, twice-declared ids and missing required values
- [x] 1.3 Keep the history honest: no rows in `addTable`; `dropColumn` and `markDecidesScope` refused under rows; `renameColumn` carries rows' values

## 2. Install and upgrade

- [x] 2.1 Install writes the declared rows as the app's own actor (`app-reference-rows.ts`)
- [x] 2.2 Upgrade: `retireRow` at its step; then add, adopt, change and reactivate to the version's declaration; Activity Log lines, overwrites included
- [x] 2.3 Preview lists the row steps and runs the writes in its rolled-back transaction; so does the release rehearsal

## 3. Lock

- [x] 3.1 Declared fields locked on every save path, retire, delete and rename refused (`managed-settings.ts`); the form's hint names the app

## 4. Tests

- [x] 4.1 `app-reference-rows.test.ts`: install, Admin lock, upgrade add/adopt/change/retire/reactivate, overwrite logged, refused row stops the preview, declaration refusals, replay both ways
- [x] 4.2 `runtime-upgrade-chain.test.ts`: from the released Forecasting, rows added through a step upgrade; rows without a step are refused
