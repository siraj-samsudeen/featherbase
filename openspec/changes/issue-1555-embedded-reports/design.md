> **Status of every decision below:** recommended by the author and adopted for now by the manager session in the owner's absence (11-Dec-2026). The owner reads them one at a time and confirms or reverses each. Slice 1 depends only on D1, D3, D5 and D6.

## Context

```mermaid
flowchart LR
  reader([Reader]) --> page[Report page<br/>Shop Floor]
  page --> reads[Report reads<br/>platform server]
  reads --> scope[Reader's places<br/>scope provider]
  reads --> filters[Reach to filters<br/>platform, slice 1]
  reads --> rows[(Report rows<br/>and grants)]
  reads --> engine{{Report engine<br/>interface}}
  engine --> dive[MotherDuck Dives<br/>first engine]
  app[App manifest<br/>declares reports] -.-> reads
```

Today the boxes "Report page", "Report reads", "Reach to filters" and the rows' rules are one client app's code. The scope provider and places are already the platform's.

## Decisions

### D1. The platform serves reports; an app only declares them

The platform lists a reader's reports, opens one and gives reports. An app says in its manifest that it has reports, which scope keys narrow them and which engine opens them.

- **For:** the second app with reports writes nothing; one place enforces "never wider than the reader's reach"; one page to keep in the platform's look.
- **Against:** a new platform surface to keep stable; the first app's special cases (a report with its own pickers, the retry of a slow report) must become general or be dropped.

Rejected: keep the code in the app and give it a kit of helpers. Each app would still wire reads, grants and a page, and each could wire them differently. That is today's cost, spread thinner.

### D2. Report rows stay in the app's own Table, which the manifest names

The app keeps its report Table (and bundles). The manifest names it and maps its columns to what the platform reads: name, engine id, filter shape, filter keys.

- **For:** rows, ids and grants already in production do not move; no migration of live data; "Add a report" writes where rows already are.
- **Against:** a column map is one more thing to declare; two apps' reports cannot be listed together without reading two Tables.

Rejected for now: one platform Table for every app's reports. It is the cleaner end state, but it rewrites live rows and every grant that points at them, on an instance in use. Revisit when a second app has reports; adoption of existing Tables (#1524) makes the move possible later without a rewrite.

### D3. A report's filters come from a closed set of shapes over two scope keys

A place says **where** (a store) and sometimes **which part of it** (some subcategories). The app declares the two scope keys; the platform calls them outer and inner. A report takes one of four shapes:

| Shape | The report is sent | Refused when |
|---|---|---|
| one | one outer value the reader chose, and its inner values or "whole" | the chosen value is not in their reach |
| whole | every outer value the reader holds whole | they hold none whole |
| each | each outer value with its inner values or "whole" | never: an empty reach is sent as empty |
| none | nothing about the reader | never |

- **For:** with four shapes, "never wider than the reach" is a property each shape is tested for once. A report whose shape cannot express a reach is refused, never widened.
- **Against:** a report that needs a third key, or a shape outside the four, needs a platform change.

Rejected: a per-report template or expression that builds the filters. It can express anything, including a filter wider than the reach, and no test can prove it never does.

### D4. A report engine is three verbs; Dives are the first engine

An engine can: open a report for a reader with a set of filters; say which filter keys a report reads; list the reports that could be added. The platform owns everything else (reach, grants, the page, the log).

- **For:** the feature's shape is "a report with filters for a reader", not "a Dive". A second engine (another BI tool, a platform-drawn report) implements three functions.
- **Against:** the interface is drawn from one engine; the second will bend it.

Rejected: build the feature around Dives and generalise later. The Dive's own words (its state keys, its ready message, its session) would spread through the page and the reads, which is how the client app's code got its shape.

**As built (slice 2):** `reports.open({ engine, id, account, token, state })` answers the frame to show, or why not. The engine owns the address it calls, its time limit, what counts as a failure and where its frames are served. The read's secrets are bound to the helper, so the engine blanks them from any answer it keeps. The other two verbs (what a report reads, what can be added) come with Add a report.

### D5. A long reach is shortened by code prefixes the app declares

Where inner values are codes in levels (two digits a line, four a group), the app declares the prefix lengths. The platform sends the shortest prefix the reader wholly holds, and the report matches by "starts with". A prefix is sent only when the reader holds every known code under it.

- **For:** a reader of many whole lines stays a few hundred bytes (an engine refused a reach of 25 × 695 codes); the rule that keeps it from widening lives beside the shapes.
- **Against:** only fits codes that nest by prefix; another hierarchy needs another rule.

Rejected: leave shortening to each engine. The "never widen" proof would then be per engine.

### D6. Until the platform serves the reads, an app reaches the mapping through its read context

Slice 1 moves only the mapping. The app's reads still exist, and an app's server module imports nothing from the platform, so the platform hands each read a `reports` helper **bound to that reader's places**. The app cannot pass other places in. The code is one file of the `shared` package that imports nothing, so an app's unit tests can stand the real helper in for the platform.

- **For:** works on `main` today; the binding is stricter than the app's own code was; the same helper serves an app whose report page is its own complex screen.
- **Against:** one more member on the read context; an app's unit tests reach the helper by a path into the platform until the app SDK (#1538) exports it.

Rejected for this slice: the app imports the mapping from the app SDK package and passes places itself. It would stack this work on a third unmerged line, and a plain import cannot bind the reader's places: the app could pass any.

### D7. Grants are the feature's own, with one seam: a group the app answers for

> Decided in the owner's absence (11-Dec-2026, by the manager session). **The question it leaves for the owner, first on his list: do Business Roles go to the platform or to the Master Data app?** This decision is built so that either answer changes one thing only.

A grant gives one report, or one bundle, to one receiver: a **person**, a **platform role**, or a **group the app answers for**. The platform does not know what a group is (a job, a business role, a team). The app declares one read that says which groups a person is in, as the scope provider says which places a person covers. The client app's Business Roles stay in the app for now and answer that read; when the owner places Business Roles, only who answers the read changes.

- **For:** grants do not wait for the Business Roles decision; one rule replaces the app's two (its old rules and its business-roles rules differ only in which groups a person is in); "why does this person see this report" stays answerable (the route is kept).
- **Against:** a second permission system beside the platform's row access (#1459), until one absorbs the other; a group's meaning is opaque to the platform, so it cannot explain a group beyond its name.

Rejected: wait for #1459 and express a grant as row access. It has no bundles, no "given by" and no route to explain, and it is not merged. Rejected: the platform learns jobs and business roles. That is the Business Roles decision made by the back door.

**As built (slice 3, first and second parts):** the rule itself, `reportsGiven(holder, grants, bundle members, groups that see every report)` in `shared`, and the client app's two rules now run on it: a job and a business role are each a group the app answers for. The platform also reads the grant rows (D10). Not yet built: the declared read for groups, the grant Tables in the manifest, giving and removing.

### D8. The slices are reordered: the engine before the reads, grants before the list

> Decided in the owner's absence (11-Dec-2026, by the author, as the manager session asked). Changes nothing a person sees.

"The platform lists a reader's reports" needs the rule for who was given which report. That rule is the grants slice, and in the client app it is tied to Business Roles, which the owner has yet to place. So the order becomes: reach to filters (done), **the engine** (slice 2), grants, the reads that list and open, the page, Add a report.

- **For:** every slice moves something whole; no hook is added that a later slice removes.
- **Against:** the visible prize (an app with no report reads of its own) comes later.

Rejected: the platform's read asks the app "may this person open this report?" through a hook. It unblocks the reads now, but the hook is exactly what the grants slice deletes.

### D9. A pure platform rule reaches an app's server through a narrow door of the app SDK

> Decided in the owner's absence (11-Dec-2026, by the author). Changes nothing a person sees.

The filters and the engine reach an app through the read's `reports` helper because they are bound to the reader (places, secrets). The grant rule is not: the app works it out for other people too (who has what, why), in reads and in actions, and from pure code. So the app's server imports it, from `@featherbase/app-sdk/reports`.

That door is separate from the SDK's main one on purpose. An app's server is bundled with whatever it imports, and the main door reaches every shape the platform checks: measured, it added about 770 KB to the client app's 337 KB server. The narrow door reaches one file that imports nothing. The client app's backend guard now admits files that come through the platform's doors and leaves them out of the app's own coverage count: the platform's tests measure them, at 100%.

- **For:** no context threaded through pure code; the app's server stays small; one rule, not two.
- **Against:** a second door to keep narrow by hand. Nothing yet checks that a file behind it imports nothing.

Rejected: put `given(...)` on the read context. Actions and pure callers have no such context, and the helper would bind nothing. Rejected: import from the SDK's main door. It triples the server bundle for one small rule.

### D10. The platform reads an app's grant rows with the reader the app hands it

> Decided in the owner's absence (11-Dec-2026, by the author, on the manager session's go-ahead). Changes nothing a person sees: the rows are read exactly as the app read them.

The app says where its grants are kept (two Tables and their columns, and what each receiver column names). The platform's code reads them, leaves out what is marked removed, and works out who is given what. It reads through the reader the app passes in, the same one the app used, so it can read no more and no less than the app could. The app still passes in the person's groups, because it is the one that answers for them.

- **For:** who may read the grant rows does not change, so no one sees a report they did not see before; works the same in a read and in an action.
- **Against:** the Tables are named in the app's code, not yet in its manifest, so the platform cannot find an app's grants by itself (it will need to, for the report page).

Rejected: the platform reads the rows under its own authority, from a manifest declaration. That decides afresh who may read grants, and should not be decided in the owner's absence. Rejected: the declared read for a person's groups now. Nothing in the platform asks for groups yet; the app passes them in until the report page needs them.

## Risks

- **Throwaway seam (D6).** When slice 2 lands, the app stops calling the helper. It stays for apps with their own report page; if none appears, it is removed.
- **A second copy of the prefix rule.** The client app's Business Roles screen shortens codes for its own summary with the app's copy of the rule (34 lines). It stays until the owner decides where Business Roles go.
- **Words stored in rows.** The client app's rows store its own names for shapes and its refusals are read by its page. Slice 1 keeps a small adapter in the app that maps them; slice 2 replaces it with the manifest's column map (D2).
