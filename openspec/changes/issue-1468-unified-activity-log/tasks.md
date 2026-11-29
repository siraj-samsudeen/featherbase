## 1. Scenario tests first

- [ ] 1.1 `apps/server/test/scenarios/request-log.test.ts`: one bound test per scenario of the spec, failing

## 2. Platform

- [ ] 2.1 Migration 0187: the Request Log Table, its indexes and the purge_request_log Scheduled Job
- [ ] 2.2 `request-context.ts` and `request-log.ts`: the notes a call gathers, the middleware that writes one row per call, the job row, the purge
- [ ] 2.3 Who, token, Table and row noted where they are known: the session check, the token check, sign-in, the save and delete paths, the Table routes
- [ ] 2.4 The registries a platform table joins: platform-schema, person-registry, row-id holders (kept through a purge), system-written

## 3. Page

- [ ] 3.1 `request-trail.ts`: an id per click, key press that submits or page opening, sent with every `/api` call, with the page; installed by the Admin's entry and the shared bar

## 4. Proof

- [ ] 4.1 The upgrade tests list migration 0187; both typechecks; every job of test.yml
- [ ] 4.2 The cost per call and the size per row, measured and written in #1468
