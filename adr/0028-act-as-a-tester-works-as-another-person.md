# ADR 0028: Act as. A tester works as another person, and every change is marked

**Status:** Accepted · **Date:** 2026-11-29 · **Supersedes:** the read-only decision of View as (#1222), recorded as D2 of `openspec/changes/view-as/design.md` ("Only reads are swapped; a change is always the tester's own"); no ADR recorded it · **Issue:** [#1469](https://github.com/siraj-samsudeen/featherbase/issues/1469) · **Change:** `openspec/changes/issue-1469-act-as`

## Context and Problem Statement

View as lets a tester see what another person sees. It was made for looking only: a read runs as
the person, and anything else ran as the tester themself. So nothing that needs an action can be
tested, an approval, a save, a submit, without asking the person for their password. A shared
password is worse than what View as was built to end: the log names the wrong person and nothing
says a tester was there.

## Considered Options

- Keep View as for looking only; testers ask for passwords when they must act.
- Let every View as tester change things as the person.
- A second capacity, Act as, with its own grant: a change runs as the person and is marked for
  good with the tester.

## Decision Outcome

Chosen: **a second capacity, Act as, with its own grant.**

1. **Its own grant.** An app names an Act as role beside its View as role. Like any role it is
   given and taken away by a System Manager. It is separate from View as and from System Manager.
2. **One button, one session.** A tester who may act is offered Act as; one who may only view is
   offered View as. The picker, the bar, Switch, Exit and the session's length are View as's.
3. **A change is the person's, marked for good.** It runs as the person through the ordinary save
   path, so their permissions and row rules decide it. The server writes the mark from the session,
   in the change's own transaction: one record per changed row (session, tester, person), and the
   same mark on the row's history. No request can set or drop it.
4. **Refused unless listed.** While acting, only rows of the organisation's own Tables, comments
   and to-dos can be changed, and only the app actions an app names as safe. A person's password,
   ways of signing in and tokens, and anyone's roles, permissions, shares and row rules, cannot.
   A System Manager is acted as only by a System Manager. A session is started only under the
   tester's own grant.
5. **Viewing now refuses changes.** While only viewing, a change is refused as read-only instead
   of running as the tester. With two modes on one check, a change from a page that shows the
   person's data must not land as one person in one mode and another in the other.
6. **Taking the grant away ends the session** at its next request. Start, switch and end are in
   the Access Log under the tester, naming the person.

### Consequences

- Good: an action can be tested as the person without their password, and the record says who
  really did it.
- Good: the record per change is kept by session, so a later release can list and undo a
  session's changes.
- Bad: a tester with the grant can change the organisation's data in another person's name. The
  mark and the Access Log are the control; the grant should be given to few.
- Bad: a route or Table added later is closed to acting until it is listed, so a tester may meet
  a refusal the person would not.
- Bad: what an app shows of its own rows (who approved, who decided) carries the mark only if the
  app reads it; the platform's own screens do.
