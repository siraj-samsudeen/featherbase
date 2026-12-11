> **Proposal only, nothing built.** Written on 11-Dec-2026 while the owner was away, at the manager session's
> direction. The owner picks an option; the spec change and tasks below describe the recommended one.

## Why

Forecasting's review pages draw their views as one underlined row of tabs, with the chosen view kept in the
address (`?tab=`) so a link or a reload opens it, hidden views keeping their drafts, and some tabs opening other
pages. That is `shared/ReviewFrame.tsx` (82 lines), and the same `.fr-tabs` look is written out by hand in four
more screens (Team Leader Review, Day Review, the reach Day Review, Needs Your Attention).

Shop Floor already has `ContentTabs`: the same keyboard, the same hidden panels that keep drafts. It differs in
three ways, and each is a choice:

| | Forecasting's tabs | Shop Floor's ContentTabs |
|---|---|---|
| Look | underlined row (the prototypes the owner agreed, 27-Nov-2026) | a quiet track, the chosen tab tinted (#1348) |
| Chosen tab | kept in the address | the caller's own state |
| A tab that opens another page | yes | no |

So this cannot move as it is: either Shop Floor gains a second tab look, or Forecasting's agreed look changes.

## Options

**A. ContentTabs gains an underlined look, the address and link tabs (recommended).** `ContentTabs` takes
`look="underline"`, link tabs, and a small hook keeps the chosen tab in the address. Forecasting's five screens
use it; `ReviewFrame` keeps only its own header, search and filters.
- For: the agreed look stays; about 60 lines of `ReviewFrame`, four hand-written tab rows and the `.fr-tabs` rules
  leave Forecasting; any app gets tabs a link can open.
- Against: Shop Floor then has two tab looks, and someone must say when each is used (suggested: the track inside
  a record, the underline for a page's own views).

**B. Forecasting takes ContentTabs as it is.** The track look replaces the underline; only the address hook and
link tabs are added.
- For: one tab look everywhere; the least code.
- Against: changes screens the owner agreed with users, across every review page. A UI change for the UI route.

**C. Leave it.**
- For: nothing changes before go-live.
- Against: the next app that wants tabs in the address writes them again.

## Recommendation

**A.** It keeps what was agreed with users and gives every app the address-kept tab. The one thing to decide is
the rule for which look goes where; a second look without a rule is how screens drift apart.

## What Changes (option A)

- `ContentTabs`: `look="underline"`, tabs that open another page, and `useAddressTab(ids)` for the chosen tab.
- The look kit shows both looks and says when each is used.
- Forecasting's five screens use it; `.fr-tabs` and `.fr-tabpanel` leave its stylesheet.

## Impact

- Shop Floor: `ContentTabs.tsx`, its story and test, the look kit.
- Forecasting: `shared/ReviewFrame.tsx` and four screens, `shared/forecasting.css`, a version step. A UI check
  against the agreed prototypes (the tabs must look as they do today).
