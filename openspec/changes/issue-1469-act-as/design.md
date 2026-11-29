## Context

View as swaps the person for reads at the one place a request learns who it is, and runs everything else as the tester (the view-as change, D1 and D2). Act as must let a change run as the person without opening any way to change what the person, or anyone, may do, and without losing who really did it.

## Decisions

### D1. A change while acting runs as the person, through the same path as their own
The session check hands a change to the rest of the request as the person, exactly as it does a read. The person's permissions, row rules, validation and triggers decide it, so a test shows what the person would really get.
*Rejected:* running it as the tester with the person's permissions copied over. Two sets of rules would have to agree, and "created by" would name the tester on a row the person's own-rows grant must reach.

### D2. Refused unless listed
While acting, a request that changes something is refused unless its route is on a short list, and a write that gets through is refused again in the save path unless its Table is open to acting.

| What | While acting | While only viewing |
|---|---|---|
| Reads (GET, app reads, the POST reads) | as the person | as the person |
| Create, save, delete a row (`/api/table`, `/api/save_row`) | as the person, marked | refused |
| Submit, cancel, amend, retire, reactivate, a workflow action | as the person, marked | refused |
| Bulk edit, bulk delete | as the person, each row marked | refused |
| An app action the app lists in `actAsActions` | as the person, marked | refused |
| Any other app action | refused | refused |
| Rename a row, import, undo an import, resolve an import conflict, purge, master sync, copies, data source actions | refused | refused |
| File upload, tags, assign, saved views, pinned charts, Table and column definitions, permissions, instance settings, apps, jobs, emails, server scripts, access requests and their decisions | refused | refused |
| Password, sign-in methods, identifiers, access tokens, service accounts, password invitations of anyone but the tester | refused | refused |
| The tester's own account (`/api/me`, linking a sign-in, agent connections, their own person record), own theme, language and list settings | as the tester | as the tester |
| View as controls (state, people, start, exit) | as the tester | as the tester |
| The browser's recent-pages trail | dropped | dropped |
| `/mcp` and anything with an access token | never in a session | never in a session |

In the save path, while acting: a Table of Featherbase's own (Person, Has Role, Permission, Data Scope, Share, Sign In Method, File, settings and the rest) is closed, except Comment and ToDo; a Table that decides people's scope is closed; an app's row readers and handing a row to someone else are closed. This holds for every caller of the save path, an app action included.
*Rejected:* a list of what is refused. A route added later would be open until someone remembered it.

### D3. The mark is written by the server, in the same transaction, from the session
The request's context carries the tester and the session; no header or field sets it. Each row changed while acting gets one `act_as_change` record (session, tester, person, Table, row, what was done, the row's new updated time), written by a trigger on every Table in the change's own transaction. History rows (Version) carry the same mark in their data, as an agent's mark is (#1101), and a created row gets its history entry even with no field change. The record, not history, is what a later release lists and undoes by session; it exists for Tables that keep no history too.
*Rejected:* a column on every Table. Every Table of every app would change shape.
*Rejected:* history alone. A Table that keeps no history would carry no mark.

### D4. One mode per tester, decided by the grant
A tester who holds the Act as role acts; one who holds only the View as role views. The session row records which, and loses its right when the grant goes: the next request ends it.
*Rejected:* letting a holder of both choose each time. The owner asked for one button.

### D5. Viewing refuses changes
With two modes on the same check, "anything else runs as the tester" would mean a change from a page showing the person's data lands as the tester in one mode and as the person in the other. While only viewing, a change is refused and says View as is read-only. This replaces the view-as change's D2 (ADR 0028).

### D6. The app says which of its actions are safe
An app's actions can give roles and grants of the app's own (Dash's give a report, change permissions). The platform cannot tell, so an action runs while acting only when the app lists it in `actAsActions`.
*Rejected:* running every action as the person. Acting would change who can see what.

```mermaid
flowchart LR
  T[Tester's browser] -->|session| C{Session check}
  C -->|controls, own account| X[Runs as the tester]
  C -->|read| R[Runs as the person]
  C -->|listed change, acting| W[Runs as the person]
  C -->|any other change| N[Refused]
  W --> G{Save path: Table open to acting?}
  G -->|no| N
  G -->|yes| M[(Row changed + act_as_change + Version mark)]
  C --> L[(Access Log: start, switch, end)]
```
