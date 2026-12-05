## Context

The owner's principles (#1523): make the common case easy with good defaults; protect by showing, not refusing; deep modules. Two refusals stay by agreement: an undeclared data-removing upgrade step, and a version that rewrites an applied step.

```mermaid
flowchart LR
  Admin[Admin / MCP] -- rename, delete, column edits --> Live[(Instance's app tables)]
  Upgrade -- steps --> Live
  Declared[Installed app's declaration] -- compared with --> Live
  Live -- differences --> Preview[Upgrade preview]
  OtherApp[Another app's actions / reads] -- as the person acting --> Live
```

## Decisions

### D1. An admin's rename keeps the table in its app

An app's table renamed by an admin keeps its app prefix and its owner: `md.Site` becomes `md.Location`, stored in the same app schema. Rejected: letting the rename move the table out of the app (a plain `Location`). That is a change of ownership, a different act, and the app's storage would have to move schemas.

### D2. Differences are computed, not stored

What differs between an app's installed declaration and the live tables is worked out when it is asked for (the upgrade preview), by comparing table and column names. Who made each change is already in the access log (renames) and the tables' history. Rejected: a stored "drift" record written by every live change. Every write path would have to remember to write it, and it would drift from what is really there. Instance health can use the same comparison.

### D3. Another app's tables are reached as the person acting

An action or read that declares another app's table reads and writes it with the acting person's permissions, as it does a platform table. Rejected: requiring the owning app to declare which of its tables others may use. No need for it yet; adopt it when one shows up.

### D4. An upgrade's access rules and job gains are listed, not limited

Every rule a version adds is applied, whatever the role (everyone, signed-out visitors, a platform role, another app's role) and whatever the table; every access a job gains is applied. Each is in the preview and the activity log. Rejected: keeping the role and table limits of #1169. It is a constraint no one needed.

## Kept, with the reason

- A job's every-row read stays limited to the app's own tables: it reads as the app, with no person's permissions behind it.
- Validators and delete guards stay on the app's own tables: they run the app's code inside another app's saves.
- App access configuration (dimension and facts tables) stays on the app's own tables: it decides who sees what in the app itself.
