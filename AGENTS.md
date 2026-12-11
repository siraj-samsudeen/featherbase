# AGENTS.md

- For OpenSpec propose/apply/verify/archive workflows, use the `change-modes` skill: one worktree,
  branch and PR per change, from proposal to archive. It overrides the two-PR flow of the
  upstream `openspec-git-discipline` skill.
- Work starts from a GitHub issue and goes one issue at a time per worker; the manager session
  stays on `main`. See the `issue-workflow` skill (issue body, red/yellow/green rating, blocked by,
  task sessions and worktrees, the UI route).

## Review guidelines

These apply to every review of a change: local reviews before a PR, and PR reviews (Codex's
GitHub reviewer reads this section).

**Stance.** The product evolves fast. Getting the functionality to fit the need matters more than
perfect code. Do not add code, or follow-up issues, for things unlikely to happen.

**Who reviews locally.** Codex, if it is available (`codex review --base main`); otherwise a
review by a different Claude model than the one that wrote the code.

**UI changes take the UI route** (the `issue-workflow` skill): mockups, a numbered checklist in
the issue, then an independent verifier against the real UI, before the owner sees code. A code
review covers only what a person can't see when testing: security, permissions, data, server
logic. No review for docs, cosmetic changes or very minor fixes.

**Adversarial review only with the human's consent.** When the agent judges the work complex or
critical — security, permissions, data — it proposes an adversarial review (or the
`adversarial-authoring` skill for a planning artifact) in one line, with the reason, and runs it
only if the human says yes. It is never mandatory.

**At most 3 review rounds.** After the third, stop and propose the next step to the human instead
of starting a fourth.

**Triage every finding before presenting it:**

1. **Breaks core functionality** — wrong results, data loss, a security hole → fix now.
2. **Plausible in real use, limited impact** → fix it if cheap; otherwise file **one** issue for
   all such findings, not one per finding.
3. **Rare or theoretical edge case** → one line in the PR body under "Deliberately not handled".
   No code, no issue.

Present the findings grouped by these three levels. In a PR review, report level 3 findings as
level 3, not as requests for changes.

## Project

Featherbase is a metadata-driven low-code app platform on a JS/TS stack. It
began as a faithful replication of [Frappe Framework](https://frappe.io/framework)
and now diverges from Frappe wherever Frappe doesn't serve this platform's own
users. This section is featherbase's own standing rules; the shared process
above comes from the template through Copier.

### Default change mode

Use **autopilot** for new and resumed changes unless the owner explicitly selects
build or learning mode. This overrides the `change-modes` skill's build default
for this repository. Autopilot removes per-test stops, not required owner decisions
or approvals for reviews, merges, deployments or destructive actions.

### Project stage

Pre-release: every interface is provisional and nothing outside this repo
depends on a name, route, schema or wire format. When one is wrong, **change it
outright**. Add no redirects, aliases, shims or compatibility flags. Migrations
that converge a developer's local database are still expected. A migration that
rewrites a live instance's data is rehearsed on a restored snapshot first
(`docs/DEPLOY.md`). Revisit this section after the first real deployment.

### Where things live

| What | Where |
|---|---|
| Setup, commands, source map | `README.md` (one instance: `pnpm dev jeyarama/dash`; boot and smoke-test: `./init.sh`) |
| Behaviour: what the system promises | `openspec/specs/`, the sole authority |
| Decisions and why | `adr/`. An accepted ADR is never edited; a changed decision is a new ADR that supersedes it ([ADR 0015](adr/0015-adrs-are-never-edited.md)) |
| Words and the words they retire | `CONTEXT.md` |
| How tests are built and run | `docs/TESTING.md` |
| Deploying and environment variables | `docs/DEPLOY.md`, `docs/PREVIEW.md` |
| Issues, ratings and labels | the `issue-workflow` skill; `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md` |
| Apps shipped with the platform (Tasker); packages the tests install | `example-apps/`; `test-apps/` (never imported by platform source: `pnpm check:platform-imports`) |
| What an app may use from the platform | `@featherbase/shop-floor` (UI) and `@featherbase/app-sdk` (every name listed in `packages/app-sdk/src/index.ts`), by package name, never by a path out of the app (`pnpm check:app-imports`). Packed for another repository by `pnpm apps:pack <folder>` ([ADR 0029](adr/0029-apps-depend-on-named-packages-packed-at-a-commit.md)) |
| Apps built for one client (`jeyarama/dash` is Dash) | `client-apps/<client>/<app>/`, run with `pnpm dev <client>/<instance>`; the client's conventions in `client-apps/<client>/CLAUDE.md` |
| A client's own tests that need the platform's test harness | `client-apps/<client>/platform-suite/{server,web}`: run by the server's and the web app's suites while the folder is here, and they leave with the client. The platform's own tests use made-up apps from `test-apps/` and the instance `example/tasker`, never a client's folder |

Don't add a document when a spec, test, ADR or PR body can carry it. A claim
about the code that no check can verify drifts; don't write it down as fact.

### Architecture invariants

1. **Everything derives from Table metadata.** Never hand-write a per-model
   table, endpoint or form.
2. **All reads and writes go through the server**, and every mutation runs the
   full trigger chain in one transaction.
3. **The Admin UI is generic**: one list view and one form view render every
   Table.
4. **No Frappe wire shapes.** They were removed on purpose.
5. **Platform, apps and instances are separate layers.** Where each lives is
   [ADR 0014](adr/0014-one-repo-for-platform-and-apps.md). Checks enforce
   the boundaries.

### Design principles

Use these principles when you design or change anything here:

1. **Make the common case easy.** Intelligent defaults, so the usual case needs
   nothing said, with a clean override for the exception. The override lives
   where the default lives.
2. **Easy to change.** Protect by showing, not by refusing: declare, count,
   preview and record what a change does, and let it happen. Refuse only what
   can't be undone. Pre-release, easy to change wins over protection.
3. **Deep modules, not shallow.** A small interface hiding a lot of work beats a
   wide interface over little.

### Trial: push to main without a PR (2026-11-09 to 2026-11-23)

For two weeks the owner is trying direct pushes to `main` instead of a PR per
change. The "main requires CI" ruleset is paused for the trial. Until the trial
ends, this section overrides the PR steps elsewhere (the `change-modes` and
`issue-workflow` skills, step 5 below):

1. **Still a branch and a worktree per issue.** Build and commit there as before.
2. **Before every push**, run the fast checks for what you changed: both
   typechecks, the test files you touched, `pnpm check:scenarios`, and
   `pnpm check:specs` / `pnpm check:unarchived-changes` when specs changed.
   Archive a finished OpenSpec change before pushing it.
3. **Bring `main` in, then push to `main`**: `git fetch origin main && git merge
   origin/main`, rerun the fast checks if the merge brought changes, then
   `git push origin HEAD:main`. A rejected push means someone pushed first:
   merge again and retry. Never force-push `main`.
4. **CI runs on `main` after each push.** Watch the run for your commit. When it
   goes red, the pusher fixes it at once or reverts their commit with
   `git revert` and pushes the revert. Others do not build on a red `main`.
5. **Hand off in the issue** instead of a PR body: what was done, the commands
   that verify it, how to try it, and the commit.
6. **Still the owner's call**: merging client work to a release branch,
   deployments, and anything destructive.

When the trial ends the owner decides whether to keep it, and the ruleset is
turned back on if not.

### How a piece of work goes

When the owner asks for a change, first ask whether to build an **explainer
brief** (the `explainer-brief` skill). It is the front door to the issue and
its OpenSpec change, not a second plan: it turns the owner's problem into the
problem, the final output and the done-when checks, writes them into the issue
and the change, and shows them as one page. The same page becomes the
hand-off at the end.

1. **Orient.** Read the issue and its OpenSpec change, `git log --oneline -20`
   and the relevant specs. Don't re-derive what an ADR already decided.
2. **Boot.** Run `./init.sh`. If the app is broken, fixing it is the task.
3. **One piece of work per session**, done fully: small, complete and working.
   Work goes one issue at a time per worker. The manager session stays on
   `main`; each issue is built in its own worktree, on branch
   `issue-<n>-<change-name>` (the `change-modes` skill). Give the worktree its
   own `.env` from `.env.example`, with its own `DATABASE_URL`, `API_PORT` and
   `WEB_PORT`, so it runs beside the main checkout and other worktrees.
4. **Verify the way a user would**: HTTP against the running server, and the
   browser for UI. Unit tests alone don't count.
5. **Record and hand off** in the PR body: what was done, the commands that
   verify it, and how the owner can try it.

Behaviour changes go through OpenSpec; every change starts from an issue. Run
OpenSpec as `pnpm exec openspec`. `pnpm check:specs` reports a finished change
that hasn't been archived yet.

### Issue ownership

- The GitHub assignee is the responsible person. Before starting an issue,
  assign it to that person (yourself for human work; the person you act for
  when using an agent).
- The issue body identifies the worker with one `Claimed by: <person> / <agent>`
  line, for example `Claimed by: Siraj / Claude Code` or
  `Claimed by: Siraj / Amp`. For direct human work, use `Claimed by: Mohammad`.
  Add the working thread and branch links when available.
- Before pickup, read the current body, comments, assignees, dependencies and
  linked/open PRs. An existing assignment, unreleased claim or active PR means
  the issue is owned: do not start competing work, even if the assignee is the
  same person you act for. Require an explicit handoff. Never expire a claim
  merely because it is old.
- Claim before building, then re-read the issue to detect competing claims;
  GitHub assignment and body edits are not an atomic lock. Stop and resolve
  conflicting ownership rather than proceeding in parallel.
- On handoff, update the claim in place. On release, mark it released and
  record unfinished work. Preserve the rest of the issue body and never clear
  another person's assignment or claim without authorization.

### Amp issue watcher

The manager queue and owner-approved operating process live in
[#770](https://github.com/siraj-samsudeen/featherbase/issues/770). New-issue events
go to its manager thread, not directly to unlimited workers. The manager may
dispatch at most three active issue workers and presents only one unresolved
design question to the owner at a time. Other questions wait in the durable
queue; workers report to the manager rather than prompting the owner directly.
This watcher-specific reporting route overrides the task-session route in the
`issue-workflow` skill. Clear requirements may proceed through implementation,
testing and a PR; merge and deployment still require explicit approval. Existing
backlog is excluded unless the owner opts it in.

### UI rules

- **Every Featherbase record shown on any screen is a RecordLink. A plain-text
  record name is a bug.** The owner's navigation rule (16-Nov-2026, #1227):
  "everything that is a record in FB has to be presented as a link". Use
  `RecordLink` from `@featherbase/shop-floor`, in the Admin, the account pages
  and every app. It takes the record's name, its identity line (#1216) and
  whether the viewer may open it. Plain text is drawn only when the viewer may
  not open the record. An app maps its own Tables to its own pages with
  `RecordPagesProvider`. The component's story documents its forms.
- **Every UI verifier checklist carries this line:** "Every record shown (person,
  store, section, department, ticket, and so on) is a link that opens it, or
  plain text only where the viewer may not open it."
- **A record link built by hand is a bug, not a variant.**
  `apps/web/test/record-links-guard.test.ts` (part of the web suite, beside the
  design guards) counts, per file, the record links still built by hand: the
  row route and `rowHref(`. Each count may only go down, and a new file must use
  RecordLink. When you convert a file, lower its count in the same commit.
- **One chrome** (#1227): the top bar (`TopBar`) and the sidebar (Admin's own,
  or `<featherbase-sidebar>` in an app) are the platform's. An app supplies
  only its nav items and page content, and gives the sidebar an `auto` column.
- **Every prototype or mockup of a Featherbase screen is drawn with the look
  kit** (#1408): `packages/shop-floor/look-kit/`. Start from its `README.md` and
  copy `starter.html`. The kit is plain HTML in the shared components' look, so
  the screen agreed with users is the screen that gets built. A prototype with
  its own colours, sidebar or control styles is not ready to be agreed. What
  the kit lacks is marked "not in the kit" on the prototype and listed in the
  hand-over, never styled by hand.

### Hard rules

- **Nothing is done on an agent's word.** It is done when a command someone
  else can run says so. This includes work handed back by another agent:
  rerun its verification yourself.
- Never end a session with the app failing to boot. Keep `./init.sh` working,
  and change it in the same commit as the setup it reflects.
- **No expectation laundering.** Never weaken an expected outcome just to get
  a pass. A known defect is pinned with `it.fails` and its issue number.
- **A discovered behaviour is not a requirement.** Ratifying it, filing it as a
  defect or raising it as a question is the owner's call.
- **Small problems are fixed at once**, inline or by a subagent. Nothing goes on
  a "later" list.
- Fix `feather-testing-postgres` in its own repo and release it; never vendor
  it here.
- **Browser checks run headless**, including e2e and verifier runs. No visible
  windows on someone's machine.
- **Desktop first.** UI is built and checked for desktop. Phone work happens
  only when the owner asks for it in that piece of work.
- **Merge PRs with a merge commit** (`gh pr merge --merge`). Squash and rebase are
  off, so keep each commit meaningful: a test, then its fix.
- **Tidy in separate commits.** Structure-only moves go in their own commits,
  before or after a behaviour change, never mixed into it. Split a file at its
  natural seams, not to reach a size.

### Code review here

Code review uses the `feather-code-review` skill, on top of the review
guidelines above.
