## Why

Web forms, the portal and web pages are not used: no app has a web form or a web page, nothing in the Admin leads to the portal, and the recent-pages log shows no visit to any of them. They still cost three addresses anyone on the internet can call, their code and their tests. The Helpdesk sample app exists to show them off and is installed nowhere (#1470).

## What Changes

- **BREAKING** Web forms are removed: the public form page and the two public addresses behind it.
- **BREAKING** The portal is removed: its list and row pages.
- **BREAKING** Web pages are removed: the public address that served them.
- The Web Form and Web Page Tables are dropped, with their rows. The owner checks both are empty on production before the deploy.
- The Helpdesk sample app is removed, with its seed, reset and verify scripts.
- Kept: showing a person only their own rows (Tickets uses it), the limit on repeated public requests (sign-in uses it), the top bar, and the Checklists sample app.

## Capabilities

### New Capabilities

### Modified Capabilities

- `web-forms-and-portal`: removed whole.
- `table-addresses`: a Table's destinations no longer include the portal.
