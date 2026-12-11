## Why

A repository that holds only apps and instances has no fast way to learn that a manifest is
wrong, that an upgrade chain does not replay, or that an instance lists an app that is not
there. Today that is learnt by installing into a database (#1537).

## What Changes

- `featherbase validate [path…]` checks every app and instance under the paths from their files
  alone: no database, no browser, no app code run.
- An app is read by the reader install uses; a settings file by the schema and scope an apply
  uses. There is no second schema.
- What the files cannot settle (a role or a Table that may be the instance's own) is listed, not
  refused.
- `--since <commit>` lists the changes that wait for an owner: grants and other access
  declarations, steps that destroy data, ways of signing in. `--json` gives the report to a
  program.

## Impact

- New: `apps/server/src/validate.ts`, `apps/server/src/validate-cli.ts`, a `validate` command
  in `tools/featherbase.mjs`, the made-up repository `test-apps/fixtures/validate`.
- `apps/server/src/instance-settings.ts` exports `checkSettingsFile`, the part of an apply's
  checks that needs no instance.
- Spec: `running-an-instance` gains one requirement.
