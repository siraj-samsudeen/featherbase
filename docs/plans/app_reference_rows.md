# Apps declare the reference rows their code relies on

Owner's decision, 02-Dec-2026 (option B, over a hand-loaded file or instance settings): a row an app's **code** relies on belongs in the app's declaration. The test is "would the app break if this row were missing or different?". Forecasting's reason list is the first case (#1500): its change form filters reasons by `direction` and `used_in`, and Day Review needs `sales_data_incomplete`.

App migrations stay structure-only (#651). They never write arbitrary rows. This plan adds one narrow kind of declared state, **the fixed rows of one of the app's own Tables**, which the engine creates and keeps in step. It is not the old run-once patches (PLAT-003, removed 29-Oct), and not #1481's fixtures (create once, never overwrite).

## 1. Shape in the manifest

Per Table, on the Table's own entry in `tables`:

```json
{ "name": "forecasting.reason", "label": "Reason", "columns": [ ... ],
  "rows": [
    { "row_id": "new_stock_arriving", "driver": "Stock", "label": "New stock arriving",
      "direction": "more", "used_in": "both", "status": "official", "sort_order": 1 }
  ] }
```

- `row_id` is required: snake_case, `^[a-z][a-z0-9_]{0,139}$`, unique within the Table.
- Each other key is a column of that Table. The value is a JSON scalar (text, number, true/false) or null.
- **Which Tables may hold rows:** only the app's own (`<app>.*`) stored Tables (`kind: table`). The Table's id pattern must accept a given id: not `opaque:` and not named from a column. A Table that decides scope (#559) may not hold rows, because a row there changes who sees what (#1169).
- **Which columns may be declared:** the Table's own declared columns that hold a value in the row. Standard columns (`created_by`, `retired_at`, …), Sub-tables and multi-select link lists are excluded. A required column without a default must be named. The save itself checks the rest (kind, choices, links) when the row is written.
- **Locked or seeded** (owner, 02-Dec-2026, on #1500: "lock what would break the app if it were missing or changed, and leave wording and order to people").
  - **Locked:** the row's declared columns, except the Table's `seeded_columns`. They are read-only on every save path, by the same lock instance settings uses (`managed-settings.ts`), and enforced on every install and upgrade. The form says "The Forecasting app relies on this. It changes only with a new version of the app."
  - **Seeded** (`seeded_columns` on the Table, such as `label`, `description`, `sort_order` and `driver`): filled when the row is made, or while the instance's row holds none. Then they are people's to edit and never overwritten.
  - A declared row cannot be deleted, retired or renamed by hand. Columns it doesn't declare stay editable.
  - The break-glass CLI can still change a locked value, as it can a locked setting. The next upgrade puts it back and records that.
  - Which columns are seeded changes only by a `seedColumns` step (`from`/`to`), so it replays like the rest.

## 2. Install and upgrade

New migration operations, each carrying what it replaces, as every operation does since #651:

| Operation | Carries | Forward | Backward |
|---|---|---|---|
| `addRow` | `table`, `row` (whole) | the row becomes declared | the row as declared after it must equal `row`; it is removed |
| `alterRow` | `table`, `row_id`, `from`, `to` (same keys; `null` = not declared) | `from` must match, then `to` | `to` must match, then `from` |
| `retireRow` | `table`, `row` (as it stood) | the row stops being declared | the row comes back |

What an instance does:

- **Fresh install.** After the Tables are created, each declared row is created.
- **Upgrade.** `retireRow` runs at its place among the steps, so a later `renameTable` doesn't lose it. After all the steps, the target declaration is brought into the database:
  - a missing row is created;
  - a declared field that differs is set;
  - a retired declared row is reactivated.

  Existing rows are adopted by `row_id`, never duplicated. That covers production's 9 hand-loaded reasons.
- **Removed from the declaration: retired, never deleted.** Links to it keep working. The reason given is "No longer declared by Forecasting 0.19.0".
- **Rows an admin created that aren't declared are left alone.** That includes Forecasting's proposed reasons and staging's 11 old `change_reason` rows.
- **Every write goes through the normal save** (`saveDoc` and retire): checks, hooks and version history, as the app's own actor `app-declaration:<app>`. That actor holds System Manager only inside that operation (`runAsSystemActor`, as instance settings and sign-in do). Each change is one Activity Log line: `app_row_added`, `app_row_changed`, `app_row_retired`, `app_row_reactivated`.
- **Preview.** The upgrade preview lists the row steps (add, change, retire) beside the Table steps, and they are part of the plan id. The release rehearsal (`migrate-rehearse`) runs the same writes in its rolled-back transaction, so a row the save would refuse fails before a deploy.

## 3. Replay both ways

The rows are part of the declared state that `validateMigrations` and `checkUpgradeDeclarations` compare. A version that changes a row without a step is refused ("does not replay to the final declaration"). That catches a hand-edited declaration, as it does for columns.

Rules that keep the history honest:

- `addTable` declares no rows. Rows come by `addRow` after it, so backward replay removes them first.
- `dropTable` declares the Table as it stood, rows included.
- `renameTable` carries the rows with the Table.
- `renameColumn` renames the field in every declared row.
- `dropColumn` is refused while a declared row names the column. Undeclare the field with `alterRow` first.
- `markDecidesScope` is refused on a Table that holds declared rows.

**#1169 still holds.** Rows are never declared on a platform Table, another app's Table, or a Table that decides scope, so a row step changes no permission or identity. Grants are checked exactly as before.

## 4. A row edited by hand under the old declaration

The declaration wins, and the overwrite is recorded:

- The version history shows the old and new values, by the app's actor.
- An Activity Log line `app_row_overwritten <app>@<version>: <table> <row_id> (<fields>)` names the fields that held something other than what the previous declaration said.

On the first adoption (a row that existed before any declaration), every field that differed counts as overwritten. On production that is the 9 hand-loaded reasons, if any field differs.

## 5. Not in this change

- Uninstall: the app's Tables are dropped, rows with them; nothing new.
- Sub-table rows and multi-select links in a declared row: not needed by any app yet.
- Code-registered (in-process) apps keep their `fixtures`.

## 6. Forecasting's declaration (#1500)

*Built as Forecasting 0.20.2, step `reasons_declared`, after #1500 landed `forecasting.reason` in 0.20.0 (0.20.1 went to #1509). Locked: `direction`, `used_in`, `status: official`. Seeded: `label`, `description`, `sort_order`, `driver`. The descriptions are the owner's, from the agreed mockup. The paragraph below is the plan as first written.*

The parallel #1500 session builds `forecasting.reason` (rename from `change_reason`, new columns, UI). This change provides the mechanism and the 10 `addRow` operations, which go into #1500's version step after its Table steps. Declared per row: `driver`, `label`, `direction`, `used_in`, `status: official`, and `sort_order` 1–10 in #1500's table order. `description` is not declared until the owner gives the wording (asked on the issue). On production, 9 rows are adopted and `sales_data_incomplete` is created. On staging, the 10 are created, and the 11 old rows stay as they are, undeclared.

## Tests

- **Declaration (no DB):** shape refusals: another app's Table, a platform Table, a Table that decides scope, an unknown or standard column, a duplicate id, an opaque-id Table. Replay of each row operation both ways. `dropColumn` and `markDecidesScope` refused under rows. A changed row without a step refused.
- **Install:** rows created, locked fields shown, a hand save refused, an undeclared column still editable.
- **Upgrade:**
  - add creates;
  - an existing undeclared row with the same id is adopted;
  - change updates;
  - remove retires;
  - re-add reactivates;
  - a hand edit is overwritten and logged;
  - an admin-created row is untouched;
  - the preview lists the row steps.
- **`runtime-upgrade-chain.test.ts`:** an upgrade from the released Forecasting that adds rows through a step passes; one that adds them without a step is refused.
