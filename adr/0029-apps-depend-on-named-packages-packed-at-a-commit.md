# ADR 0029: Apps depend on named packages, packed from the platform's source at a commit

**Status:** Accepted · **Date:** 2026-12-11 · **Builds on:** [ADR 0011](0011-platform-app-instance.md), [ADR 0014](0014-one-repo-for-platform-and-apps.md) · **Issue:** [#1538](https://github.com/siraj-samsudeen/featherbase/issues/1538)

## Context and Problem Statement

An app could be built only inside a platform checkout. Its `package.json` named Shop Floor by a
folder path (`file:../../../packages/shop-floor`), its stylesheet named Shop Floor's folder so
Tailwind could find the class names, and a few files imported `packages/shared` or another app's
source by relative path. A client's apps now live in a repository of their own; that repository's
Dockerfile had to download the platform's source and put the apps back where they used to live.

Two questions: what may an app use from the platform, and how does a repository outside this one
get it?

## Considered Options

For the surface:

- Let apps import any platform file by path, as before.
- A small set of packages with explicit exports, depended on by name.

For delivery:

- Publish the packages to a registry (npm, or GitHub Packages).
- Carry the packages inside the published platform image.
- Pack them from the platform's source at the pinned commit.

## Decision Outcome

**The surface is four packages, each depended on by name.**

| Package | Holds | Who imports it |
|---|---|---|
| `@featherbase/shop-floor` | the UI: components, theme, format, sidebar, hierarchy, icons, stylesheet | an app's pages |
| `@featherbase/app-sdk` | page addresses, the shapes the platform checks, the scope rule, the server module's types | an app's source and tests |
| `@featherbase/app-test-kit` | the real server for an app's platform tests: the rolled-back test fixture, the server functions those tests call, a Vitest preset | an app's `platform-test/` |
| `tickets` (its `exports` only) | the report-feedback contract another app raises a ticket with | an app that raises tickets |

`packages/app-sdk/src/index.ts` and `packages/app-test-kit/src/index.ts` list every name; nothing
is exported by `*`. `shared` stays a
workspace package with no name outside: an app never imports it. An app importing anything else by
a path that leaves its folder fails `pnpm check:app-imports`.

**Delivery is `node tools/pack-app-packages.mjs <folder>`, run on the platform's source at the
commit the app repository pins.** It writes one tarball per package. It needs Node and npm only:
no install, no git. The app names the tarballs in `package.json`
(`"@featherbase/shop-floor": "file:../.featherbase/featherbase-shop-floor.tgz"`).

Why not a registry: the platform repository is public and the app repository already pins it by
one commit, to match the server image built from that commit. A registry adds a second version to
keep in step with that commit, a publishing step, and a token (GitHub Packages asks for one even
to read a public package). Packing from source has one version, the commit, and no secret.

Why not the image: an app developer would need Docker to typecheck. The image can carry the same
tarballs later; the pack tool is what would put them there.

The packages ship TypeScript source, as they do in this repository. The app's own compiler and
bundler build them, so there is no build step to publish and no second copy of the output to drift.
Each tarball that uses `shared` carries it inside (`bundleDependencies`), so npm never looks the
name `shared` up in a registry, where it belongs to someone else. A tarball's bytes depend only on
its files, so an app's lockfile changes when what it depends on changed.

Shop Floor's stylesheet names its own class sources. An app's stylesheet names only its own
folder.

### Consequences

- An app repository builds and runs its unit tests with no platform checkout
  (`node tools/prove-app-builds-alone.mjs <app>`; CI runs it for Tasker).
- The surface is small on purpose. An app needing a name the SDK lacks adds it to
  `packages/app-sdk/src/index.ts`, in the platform, where it is reviewed as public surface.
- Changing a package's file changes the checksum in every app lockfile at the next pin bump. That
  is the pin working.
- The platform's own HTTP tests of Tasker (`apps/server/test/tasker-*.test.ts`) stay the platform's.
  Their Vitest config moved from Tasker's folder to `tools/`.

## Platform tests: decided in the owner's absence

An app's platform tests ran *inside* `apps/server`: a script copied them into its `test/` folder,
and they imported fifteen of the server's files by path. The owner was asked how such tests should
run from an app's own repository and was away. The manager session decided on 11-Dec-2026, to be
confirmed or reversed by the owner:

**The platform ships a test kit, `@featherbase/app-test-kit`, that runs the platform's own server
code in the test's process.** Considered and not chosen: tests over HTTP against the published
image (kept as the fallback; it would mean rewriting every test that reads the database or calls a
server function, and needs Docker to run one test), and a second, lighter implementation of the
platform for tests (it would drift from the real one).

- The kit's tarball carries the server (source, migrations, test harness) and `shared` inside, the
  same way the other packages carry `shared`. The app installs what the server needs from the
  registry.
- A test imports the fixture and the server functions it calls from the kit, by name. The kit's
  `platformTests()` preset gives the app's own Vitest the settings the server's suite runs with:
  one file at a time, the database migrated first, the kit's TypeScript compiled, and one copy of
  Vitest and of React shared between the kit and the app.
- The tests need a PostgreSQL test database (`DATABASE_URL`), as before.

Cost: the kit's exports are server functions, so they are surface the platform now has to keep or
change with care. The list is short and each name is there because a test uses it. If the owner
prefers the image, the tests' imports are already in one place to change.
