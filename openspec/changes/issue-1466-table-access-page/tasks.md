## 1. Scenario tests

- [x] 1.1 Bind every table-access scenario (`apps/web/test/scenarios/table-access.test.tsx`)

## 2. Platform

- [x] 2.1 The rule as a sentence in shared (`rowRuleSentence`), beside `rowRuleWords`
- [x] 2.2 One System-Manager-only read of a Table's access: its rule and where it comes from, the rules and columns it can take, the kinds of place, and the further limits as counts and words
- [x] 2.3 Shared components: a choice of cards, a picker of several values and a toast that stays, each with its story

## 3. The page

- [x] 3.1 "Access" in the Table's menu and at `table/<table>/access`; the permission grid and its address removed
- [x] 3.2 Section 1: the grants of the roles that hold one, and adding a role
- [x] 3.3 Section 2: the five choices, their pickers, where the rule comes from, the sentence, and a refusal beside its choice
- [x] 3.4 Section 3: Data Scope, shares and the app's access policy, read only
- [x] 3.5 The Table builder and the import wizard say a new Table is closed and link to the page

## 4. Proof

- [ ] 4.1 The page driven in a browser on a local instance with made-up data; a screenshot of each state in `docs/design/access-screens/built/`
- [ ] 4.2 An independent verifier checks the issue's numbered checklist against the real page
