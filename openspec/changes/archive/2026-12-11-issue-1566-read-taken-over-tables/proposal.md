## Why

Rehearsing #1524 on a copy of a real instance: once an app took over plainly named Tables (Site, Employee), the other installed apps that read them broke. Base-Table reads were refused with "Table Employee is not supported as a base Table" (fixed by #1523), and a scope provider reading such a Table unmarked silently found it "not available", so its pages answered 200 with empty lists. Nothing warned before or after: the install preview named no affected app, and instance health stayed green (#1566).

## What Changes

- A Table another app took over stays readable, as before, by every app the instance links it for: as a base Table, and by a scope provider that names it as read unmarked. Only the provider's own Tables must carry the decides-scope mark.
- The install's catalog entry names, for each Table it would take over, the installed apps that read it.
- Instance health gets one check per app that links Tables: every linked Table can be read by it (it exists, is a plain Table, and has every column the app declares reading).

## Capabilities

### Modified Capabilities

- `trusted-runtime-packages`: reading a Table another app took over; the preview names its readers.
- `instance-health`: a check that every Table an app links can be read by it.

## Impact

- `apps/server/src/person-scope.ts` (the unmarked-read rule), `apps/server/src/table-adoption.ts` (preview), `apps/server/src/instance-health.ts`.
- Builds on #1523 (`change-proposals.ts` `reachable()` no longer refuses another app's Table).
