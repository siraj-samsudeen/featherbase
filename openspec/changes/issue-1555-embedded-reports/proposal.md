## Why

An app that shows reports built elsewhere (a dashboard in a warehouse tool, embedded in a page) writes everything around them itself today: the page that opens one, what each reader may see in it, who has been given which report, and adding a new one. One client app carries about 4,300 lines for this, and none of it is about that client. An app should be declarations plus only the screens the platform cannot express, so this work belongs to the platform: the next app with reports then declares them and writes no code.

> Decided in the owner's absence (11-Dec-2026, by the manager session), for the owner to confirm or reverse: reports become a platform feature. The decisions in `design.md` are recommendations until he has read each one.

## What Changes

- **A reader's reach becomes a report's filters, in the platform.** The platform turns the places a reader covers into the filters a report reads, or a refusal when the report cannot show that reach. It is never wider than the reach. (Slice 1, built in this change's first PR.)
- **Reports are rows the platform lists and opens.** An app declares that it has reports and which scope keys narrow them; the platform offers each reader theirs and opens one. (Slice 2.)
- **One report page.** The page that shows a report, its choices (which place, which month) and a plain reason when it cannot open. (Slice 3.)
- **Giving reports.** A person, a role, a job or a bundle of reports; who has what, and why. (Slice 4.)
- **Adding a report.** Pick one from the engine, see what each person will see in it, add it. (Slice 5.)
- **Report engines.** What builds and serves a report sits behind a small interface. The first engine embeds MotherDuck Dives.

The slices are built in the order of `design.md` D8: filters, the engine, giving, the reads, the page and adding. Each slice is its own PR. The client app that has this code today is switched over and its code deleted per slice, with no change in what its readers see.

## Capabilities

### New Capabilities

- `embedded-reports`: reports built elsewhere, shown inside an app's page to each reader within their reach.

### Modified Capabilities

- None in slice 1. Later slices move the promises of `dash-reports` and `report-access` here as each is built, without changing them.

## Impact

- Platform server: a new module for reach-to-filters, handed to an app's reads through the read context; later, report reads, grants and engines.
- `packages/shared`: the read context's type gains `reports`.
- Shop Floor: the report page and the giving screens, in later slices.
- Dash: one version step per slice, code only; its report code leaves slice by slice.
- No data moves in slice 1. Slices 2 and 4 decide where report rows and grants live (design D2, D7).
