// The Vitest settings an app's platform tests run with. Plain JavaScript: a
// config file is loaded by Node itself, which will not read TypeScript from
// node_modules.
//
//   // vitest.platform.config.ts, in the app
//   import { platformTests } from '@featherbase/app-test-kit/vitest'
//   export default platformTests({ root: import.meta.dirname, include: ['platform-test/**/*.test.ts'] })
//
// The database is DATABASE_URL, or featherbase_test on this machine. It is
// migrated before the run. Tests run one file at a time: they share one job queue.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export function platformTests({ root, include, env = {}, test = {}, ...rest }) {
  // The kit's fixture and the test files must share the app's one copy of
  // Vitest (and of React, for a page test), wherever the kit itself sits.
  const fromApp = createRequire(join(root, 'package.json'))
  const vitest = join(dirname(fromApp.resolve('vitest/package.json')), 'dist/index.js')
  return {
    root,
    ...rest,
    resolve: { ...rest.resolve, alias: { vitest, ...rest.resolve?.alias }, dedupe: ['react', 'react-dom', ...(rest.resolve?.dedupe ?? [])] },
    test: {
      include,
      fileParallelism: false,
      testTimeout: 15_000,
      // The development sign-in: a test signs people in without a password.
      env: { ALLOW_MOCK_OAUTH: '1', ...env },
      globalSetup: [fileURLToPath(new URL('./src/global-setup.ts', import.meta.url))],
      ...test,
      // The kit, the server and shared ship TypeScript source.
      server: { deps: { inline: ['feather-testing-postgres', /@featherbase[\\/]/, ...(test.server?.deps?.inline ?? [])] } },
    },
  }
}
