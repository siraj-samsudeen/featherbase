## 1. Platform

- [x] 1.1 A base-Table read answers the same after another app takes the Table over. Verify `apps/server/test/taken-over-readers.test.ts`.
- [x] 1.2 A scope provider reads unmarked a Table another app owns; only its own must be marked. Verify `apps/server/test/taken-over-readers.test.ts`.
- [x] 1.3 The catalog entry names the installed apps that read a Table it would take over. Verify `apps/server/test/taken-over-readers.test.ts`.
- [x] 1.4 Instance health: "Linked Tables can be read". Verify `apps/server/test/linked-tables-health.test.ts`.

## 2. Verify

- [x] 2.1 Over HTTP on a running local server: the issue's reproduction, before and after.
