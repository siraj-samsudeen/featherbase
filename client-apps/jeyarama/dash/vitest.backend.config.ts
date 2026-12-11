import { fileURLToPath } from 'node:url'
import { relative, resolve } from 'node:path'
import { backendSources } from './scripts/backend-coverage.mjs'
import { defineConfig } from 'vitest/config'
import type { BaseCoverageProvider } from 'vitest/node'
import { platformTests } from '@featherbase/app-test-kit/vitest'
import { platformApp } from './scripts/platform-app.mjs'

const app = fileURLToPath(new URL('.', import.meta.url))
const platform = process.env.DASH_BACKEND_COVERAGE === '1'
const root = app
// The platform profile: platform-test/ on the real platform, loading a copy of the app whose
// server bundle carries the original sources' counters.
const onPlatform = platform ? platformTests({ root, include: ['platform-test/**/*.test.ts'], env: { DASH_DIR: platformApp({ coverage: true }) } }) : undefined
// Follow the actual server bundle's imports, not a hand-maintained subset of
// the app or the platform's unrelated server coverage denominator.
const sources = backendSources()

export default defineConfig({
  root,
  // As in vite.config.ts: the page tests render Shop Floor's components on this app's one React.
  resolve: onPlatform?.resolve ?? { dedupe: ['react', 'react-dom'] },
  test: {
    ...(onPlatform ? onPlatform.test : { include: ['src/**/*.test.ts', 'src/**/*.test.tsx'], server: { deps: { inline: [/shop-floor/, /lucide-react/] } } }),
    reporters: ['default', {
      onCoverage(coverage: unknown) {
        const map = coverage as ReturnType<BaseCoverageProvider['createCoverageMap']>
        if (JSON.stringify(map.files().sort()) !== JSON.stringify(sources))
          throw new Error('Dash backend coverage must contain exactly the original server source inventory')
        const summary = map.getCoverageSummary()
        for (const metric of ['statements', 'functions', 'lines', 'branches'] as const)
          if (summary[metric].total <= 0) throw new Error(`Dash backend ${metric} denominator is empty`)
      },
    }],
    coverage: {
      enabled: true,
      provider: 'custom',
      customProviderModule: resolve(app, 'scripts/backend-coverage-provider.mjs'),
      allowExternal: true,
      include: sources.map(file => relative(root, file)),
      // The runtime already carries original-source counters. Never instrument
      // the bundle a second time or include its generated code in the report.
      exclude: ['**/*.test.*', '**/node_modules/**'],
      reportsDirectory: resolve(app, '../../../coverage/dash-backend', platform ? 'platform' : 'unit'),
      reporter: ['text', 'json', 'json-summary'],
      reportOnFailure: true,
    },
  },
})
