## 1. Scenario tests

- [x] 1.1 Bind every access-overview scenario (`apps/web/test/scenarios/access-overview.test.tsx`)

## 2. Platform

- [x] 2.1 One System-Manager-only read of every Table's access, `GET /api/access/tables`: names, counts and words, in a fixed number of queries

## 3. The screens

- [x] 3.1 "Access to Tables" at `access/tables`: the list, its tags, its filters with counts and its search, from the platform's list, chip, tag and search components
- [x] 3.2 The sidebar group "Access": Tables, People, Roles, Access Log

## 4. Proof

- [x] 4.1 The list and the group driven in a browser on a local instance with made-up data; screenshots in `docs/design/access-screens/built/`
- [x] 4.3 The verifier's second round: a grant for a person's own rows is said beneath who reaches the Table, and counts as narrowed
- [ ] 4.2 An independent verifier checks the issue's numbered checklist against the real screens
