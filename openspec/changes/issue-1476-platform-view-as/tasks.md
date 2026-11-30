## 0. Tidy

- [ ] 0.1 Archive the #1222 `view-as` change, so this change can modify its spec (structure only, its own commit)

## 1. Scenario tests first

- [ ] 1.1 One bound test per scenario of the two delta specs, red before the platform work

## 2. Platform

- [ ] 2.1 Migration: both roles exist; neither is listed among the roles any installed app created; any App Role Binding that carries one becomes a direct grant to the people who hold it through that binding, and the binding goes
- [ ] 2.2 `TESTER_ROLES` beside `PLATFORM_ROLES`; refused in the everyone setting (System Manager's wording), App Role Bindings, org chart roles and role defaults; an app's install never creates or removes them
- [ ] 2.3 The tester check reads the platform roles; acting wins when a person holds both; no app needs to be installed or switched on
- [ ] 2.4 The built-in search: every word matches the name, the email or a role the person holds; the person line is email · roles; an app's `people.search` adds matches and its own line
- [ ] 2.5 Remove the manifest's `viewAs`; `actAsActions` stays per app

## 3. Web

- [ ] 3.1 The picker's search hint and the person line as agreed in #1476

## 4. Apps

- [ ] 4.1 Dash: drop `viewAs`, its people search becomes `people.search`, a version step and release note
- [ ] 4.2 Tasker and Tickets: `actAsActions` for every action (none gives roles or access), a version step each

## 5. Proof

- [ ] 5.1 Both typechecks, the touched test files, `pnpm check:scenarios`, `pnpm check:specs`
- [ ] 5.2 On an instance with only Tasker and Tickets: a System Manager gives View As Tester; the tester views as a colleague and exits; the same for Act As with an undone change (HTTP and the browser, headless)
- [ ] 5.3 Dash: a person who held View As Tester before the migration still views as before
- [ ] 5.4 The strongest review (Codex, or a different model), then an independent UI verifier for the picker

## 6. The owner's approval

- [ ] 6.1 Siraj agrees the design in #1476, then says ship it; archive this change before the push
