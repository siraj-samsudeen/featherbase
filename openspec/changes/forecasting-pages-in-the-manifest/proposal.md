> **Proposal only, nothing built.** Written on 11-Dec-2026 while the owner was away, at the manager session's
> direction. The owner picks an option; the spec change and tasks below describe the recommended one.

## Why

Forecasting's page shell (`client-apps/jeyarama/forecasting/src/App.tsx`, 243 lines) is the last piece of app code
that is mostly a list: ten pages, each with a key, a label and an icon, and who sees three of them. Equipment, Dash
and Tasker declare their sidebar rows in the manifest's `sidebar`; Forecasting declares none and gives every row at
run time. Moving Forecasting towards configuration means asking how much of this shell can be declared.

What the shell holds today:

| Part | Lines (about) | What it is |
|---|---|---|
| The page list and the sidebar rows | 45 | keys, labels, icons; Changes, Reasons and Approvals shown to some people |
| The address builder | 30 | `?view=`, and which filters a move between pages keeps or drops |
| Picking the page | 100 | which component draws, from the view, the person's reach and the address |
| The frame | 70 | loading the Run and who is signed in, the look-only line, record pages |

## Options

**A. Declare the rows in the manifest's `sidebar` (recommended).** The seven rows everyone sees become declared
rows, as in Equipment. Changes, Approvals and Reasons stay run-time rows: who sees Changes and Approvals is a fact
of the org chart (whose changes are final, who decides), not a role, and Reasons is for a System Manager, a
platform role, where a declared row may name only the app's own roles.
- For: uses what the platform has today (declared rows, rows for some roles); the rows appear in the command bar
  without the page being open; no new platform idea.
- Against: small, about 30 lines leave the app. Needs one addition: a declared row's address today is a hash
  (`#jobs`), and Forecasting's pages are chosen by `?view=`, so either declared rows accept a query address or
  Forecasting moves its page key to the hash.

**B. Declare pages, not only rows.** The manifest gains `pages`: for each, a key, label, icon, who it is for and
the name of the component that draws it. Shop Floor reads the address, picks the page and draws the frame.
- For: the page list, the address builder and the frame leave every app, about 150 lines here and the same again
  in Dash and Equipment.
- Against: "picking the page" in Forecasting is not a lookup. The same view draws four different components by the
  person's reach and the address. A declared form either cannot say that, or grows conditions until it is code
  written in JSON. It is a new platform idea with one real user so far.

**C. Leave it.** The shell is counted as Forecasting's own page code.
- For: no work, no risk before go-live.
- Against: the row list stays duplicated knowledge between the app and the sidebar.

## Recommendation

**A, with the hash.** Forecasting moves its page key from `?view=` to the hash so declared rows work unchanged, and
the address builder shrinks with it. B waits until a second app has pages chosen by more than their key; then the
shape can be drawn from two real cases.

## What Changes (option A)

- Forecasting's manifest declares the seven sidebar rows everyone sees.
- Forecasting's page is chosen by the hash; old `?view=` addresses are not kept (pre-release, AGENTS.md).
- Changes, Approvals and Reasons stay run-time rows.

## Impact

- `client-apps/jeyarama/forecasting/featherbase.json`, `src/App.tsx`, the pages' links (`address(...)`), a version step.
- Every saved link into Forecasting changes shape. Tours and e2e that open `?view=` follow.
- No platform change if the hash is used.
