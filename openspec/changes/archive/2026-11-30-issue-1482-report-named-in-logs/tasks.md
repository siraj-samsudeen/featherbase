## 1. Platform

- [x] 1.1 `recordView({ record })` names the record in the Access Log; `noteRecord(table, row)` names it in the Request Log (`apps/server/test/app-datasets.test.ts`)

## 2. Dash

- [x] 2.1 The Dive session reads name the report in both logs and in `dash_embed_session_opened` / `_failed` / `dash_report_refused` (`src/server.test.ts`, `platform-test/report.test.ts`)
