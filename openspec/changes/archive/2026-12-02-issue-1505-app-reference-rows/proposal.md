# Apps bring the fixed rows their code relies on

## Why

Some apps can't work without certain rows in their own tables. Forecasting's change form, for example, offers reasons from a list and filters them by direction, and its Day Review needs one particular reason. An upgrade could change tables but never rows, so every instance had to load such a list by hand, and an instance that missed the step showed an empty form (#1481).

The owner decided on 02-Dec-2026 that a row an app's code relies on belongs to the app itself. The test is "would the app break if this row were missing or different?" (#1505).

## What Changes

- An app's version may declare fixed rows of one of its own tables.
  - Installing the app creates them.
  - An upgrade adds, changes and retires them through steps that say what they change, so the app's history still reads both ways.
  - A row the instance already holds under the same id is taken over, never duplicated.
  - A row the version stops declaring is retired, never deleted.
  - Rows the instance made itself are left alone.
- Owner, 02-Dec-2026 (#1500): what the code relies on in a row (a reason's direction, where it is used) can't be changed in Admin, and the next upgrade puts back and records a value changed anyway. The row's wording and order are filled in once and then left to people.
- Fixed rows are allowed only in the app's own tables, never Featherbase's, another app's, or one that decides people's scope.

## Capabilities

### Modified Capabilities

- `trusted-runtime-packages`: apps declare the fixed rows their code relies on.

## Impact

- **Server:**
  - app migrations (`runtime-migrations.ts`), with new row steps;
  - install and upgrade (`apps.ts`, `runtime-packages.ts`);
  - the new `app-reference-rows.ts`;
  - the shared field lock (`managed-settings.ts`).
- **First use:** Forecasting's reason list (#1500).
