// platform-test/: Dash on the real platform, in this process, every test in a
// rolled-back transaction (@featherbase/app-test-kit). Build first (npm run build):
// the platform loads dist/, as an instance does.
//
//   npm run test:platform                      every file
//   npm run test:platform -- report.test.ts    one file
//
// The database is DATABASE_URL, or featherbase_test on this machine.
import { platformTests } from '@featherbase/app-test-kit/vitest'
import { platformApp } from './scripts/platform-app.mjs'

export default platformTests({
  root: import.meta.dirname,
  include: ['platform-test/**/*.test.ts'],
  // The app folder the platform loads: a disposable copy of what the image ships.
  env: { DASH_DIR: platformApp() },
})
