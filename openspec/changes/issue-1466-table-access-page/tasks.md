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

## 4. What the verifier found (round 1)

- [x] 4.1 Save is one request, saved whole or not at all (`PUT /api/table_def/:name/access`); returning to the app's rule waits for it
- [x] 4.2 Leaving with a change unsaved asks first, with the record form's own bar and question
- [x] 4.3 The page opens for a System Manager on a Table whose access policy keeps them from its rows, and says who the policy lets in
- [x] 4.4 Places: the refusal in the page's words, one column for one kind of place, no Person column offered
- [x] 4.5 The Data Scope and shares counts link to their lists, narrowed to the Table
- [x] 4.6 A Table connected or copied from an outside database says it is closed
- [x] 4.7 The breadcrumb, the look of a disabled choice and its focus ring; System Manager is not offered as a role that reads every row

## 5. Proof

- [ ] 5.1 The page driven in a browser on a local instance with made-up data; a screenshot of each state in `docs/design/access-screens/built/`
- [ ] 5.2 An independent verifier checks the issue's numbered checklist against the real page
