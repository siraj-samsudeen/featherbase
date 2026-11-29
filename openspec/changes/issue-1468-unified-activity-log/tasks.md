## 1. Scenario tests first

- [x] 1.1 `apps/server/test/scenarios/request-log.test.ts`: one bound test per scenario of the spec

## 2. Platform

- [x] 2.1 Migration 0187: the Request Log Table, its indexes and the purge_request_log Scheduled Job
- [x] 2.2 `request-context.ts` and `request-log.ts`: the notes a call gathers, the middleware that writes one row per call, the job row, the purge
- [x] 2.3 Who, token, Table and row noted where they are known: the session check, the token check, sign-in, the save and delete paths, the Table routes
- [x] 2.4 The registries a platform table joins: platform-schema, person-registry, row-id holders (kept through a purge), system-written

## 3. Page

- [x] 3.1 `request-trail.ts`: an id per click, key press that submits or page opening, sent with every `/api` call, with the page; installed by the Admin's entry and the shared bar

## 4. Proof

- [x] 4.1 The upgrade tests list migration 0187; both typechecks; every job of test.yml
- [x] 4.2 The cost per call and the size per row, measured and written in #1468

## 5. The owner's approval

- [ ] 5.1 Siraj approves the design in #1468 (the options, reads in full, 30 and 400 days); then this change is archived and the branch goes to main
