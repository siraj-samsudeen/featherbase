## Why

`featherbase validate` (#1537) runs before a push and in CI, but a deploy changed an instance's
apps without saying what in it needs an owner. Validate also left out what loading an app's
files checks of its declaration, and listed a new app's grants one per line (#1552).

## What Changes

- A deploy of an instance shows, before it changes anything of the instance, what validate says
  of it: its errors, and what the deploy changes that needs an owner, measured from the apps as
  installed. Shown, never refused.
- Validate checks an app's declaration as loading its files does, from the manifest alone.
  What needs the app's built code stays with loading it: the handlers its server module must
  export, that module's platform version, and the client folder's page.
- A new app's grants are summed up by role and operation.

## Impact

- `apps/server/src/runtime-packages.ts`: the manifest-only checks of `loadArtifact` become
  `checkDeclaration`, called by both.
- `apps/server/src/validate.ts`, `deploy-instance.ts`, `pre-deploy.ts`.
- Spec: `running-an-instance`, one requirement added and one modified.
