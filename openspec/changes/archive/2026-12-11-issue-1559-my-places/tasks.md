## 1. Platform

- [x] 1.1 `GET /api/my_places` answers the signed-in person's count of places, 0 in every failing case. Verify `apps/server/test/scenarios/scoped-app-reads.test.ts`, `apps/server/test/scoped-tables.test.ts`.
- [x] 1.2 `myPlaces()` in the app client; `AppStart`'s `ready` may answer `'no-access'`. Verify `apps/web/test/app-client.test.ts`, `apps/web/test/app-start.test.tsx`.

## 2. Forecasting

- [x] 2.1 Forecasting asks the platform; its `my_places` read, handler and manifest entry are removed, with a version step. Verify `npm test` in `client-apps/jeyarama/forecasting`, `apps/server/test/runtime-upgrade-chain.test.ts`.
