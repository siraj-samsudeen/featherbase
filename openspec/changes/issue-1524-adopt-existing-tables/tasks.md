## 1. Platform

- [ ] 1.1 A packaged app may declare a plainly named Table. Verify `apps/server/test/table-adoption.test.ts`.
- [ ] 1.2 Install adopts an unowned Table: rows, links, grants kept; declared columns added; instance columns kept; differences left and listed; activity log. Verify `apps/server/test/table-adoption.test.ts`.
- [ ] 1.3 Another app's Table, a platform Table and a view are refused. Verify `apps/server/test/table-adoption.test.ts`.
- [ ] 1.4 The catalog shows what an install would adopt; the upgrade preview shows what an added Table would adopt. Verify `apps/server/test/table-adoption.test.ts`.
- [ ] 1.5 Deploying twice is a no-op. Verify `apps/server/test/table-adoption.test.ts`.
- [ ] 1.6 Instance health: "Tables match the app". Verify `apps/server/test/table-adoption.test.ts`.

## 2. Verify

- [ ] 2.1 Over HTTP on a running local server: a small app installed over a hand-made Table; catalog, activity log, `/api/instance-health`.
