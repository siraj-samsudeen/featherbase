## Why

An app whose Tables are read within each person's places (#1454) has to tell two empty pages apart: "nothing is loaded yet" and "you have no access". Someone with no place reads a scoped Table as empty, so the page cannot tell from its data. Forecasting asks through a read of its own (`my_places`: a declared operation, a handler, a manifest entry and a test) to learn one number the platform already knows. Every app with scoped Tables would write the same (#1559).

## What Changes

- The platform answers the signed-in person how many places the instance's org-chart scope provider gives them: `GET /api/my_places` → `{ places: n }`.
- It answers 0 and never refuses: no provider on the instance, a provider that is not set up or fails, or one that gives the person nothing. It says nothing about anyone else. Under View as it answers for the person viewed, as every read does.
- `myPlaces()` in Shop Floor's app client asks it; `AppStart`'s `ready` may answer `'no-access'`.
- Forecasting asks the platform; its own `my_places` read is removed.

## Capabilities

### Modified Capabilities

- `scoped-app-reads`: a person can ask how many places they have.

## Impact

- `apps/server/src/app-routes.ts` (the route), on `placesOf` (`place-scope.ts`), which already answers none in every failing case.
- `packages/shop-floor/src/app-client.ts`, `AppStart.tsx`.
- `client-apps/jeyarama/forecasting`: `server.ts`, `scoped.ts`, `main.tsx`, the manifest's `reads`.
- No migration.
