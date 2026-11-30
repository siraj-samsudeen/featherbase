# Design: View As and Act As as platform features (#1476)

Status: proposed, for the owner's agreement one decision at a time.

```mermaid
flowchart LR
  SM[System Manager] -- gives on the Person --> R[(View As Tester / Act As Tester<br/>platform roles)]
  R --> T{tester check<br/>view-as.ts}
  T -- acting wins --> ACT[Act As session]
  T --> VIEW[View As session]
  P[Built-in person search<br/>name · email · role] --> PICK[Picker in the shared bar]
  A[An app's people.search<br/>e.g. Dash: code · job · store] -. optional .-> PICK
  PICK --> T
  ACT --> LOG[(Access Log, act_as_change, Undo)]
  VIEW --> LOG
```

Before: the tester check asked each installed, switched-on app for its `viewAs` declaration (role, people read, act role). After: it asks only whether the person holds a platform role. Everything after the check (sessions, guards, routes, marks, undo, the 60-minute end) is unchanged.

## D1. Dash moves onto the platform roles (recommended)

The platform owns "View As Tester" and "Act As Tester" under the same names Dash used. A Person's roles point at a role by name, so everyone who holds them on production keeps them. Dash's `viewAs` declaration and the manifest field are removed (pre-release: no alias). Dash keeps its staff search as `people.search` beside `people.describe`, and keeps its own grants for testers (they read every report).

Rejected: keep Dash's declaration as a second way in. Two ways to become a tester means two places to check and two places to forget a guard; the declaration also lets any app make its own role a tester role, which is exactly the "given automatically" path the owner wants closed.

Production: the migration removes the two roles from Dash's list of roles it created, so uninstalling Dash can never delete them.

## D2. Held only by a direct grant (recommended)

The roles count only when they are on the Person's own roles. They are refused in "Roles for everyone who signs in" (System Manager's wording), in App Role Bindings, in org chart roles and in an app's role defaults. Any binding that carries one today becomes direct grants for the people who hold it through that binding, and the binding goes (a no-op when none exists; rehearsed on a snapshot before production).

Rejected: allow bindings. A binding gives the role to everyone who later holds the bound role, which is automatic in all but name.

## D3. The built-in search and the person line

Every typed word must match the person's name, email or a role they hold. Under each name the picker shows `email · first role · +N more`. Where an app's `people.search` or `people.describe` says who the person is, its line wins (Dash: `KL-1234 · Team Leader · Lakeside`). Today's picker shows no email on purpose; showing it is new, and is the cheapest way to tell two people of the same name apart.

Rejected: name only, or name and roles only. Two "Ravi Kumar"s are then indistinguishable on an instance with no staff list.

## D4. Tasker and Tickets open their actions to acting

Act As refuses every app action an app has not listed in `actAsActions`. Tasker and Tickets list none, so a tester acting there could only change rows through the generic form. Both list every action: none of them gives roles or access (Tickets' data quality rules are data, not access).

Rejected: list none and rely on the Admin form. The done-when test would pass but the tester could not use the apps the way the colleague does.
