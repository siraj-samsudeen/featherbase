export interface PlatformTestOptions {
  /** The app's folder: `import.meta.dirname` in its config file. */
  root: string
  /** The platform test files, from `root`. */
  include: string[]
  /** Variables the tests run with, beside the kit's own. */
  env?: Record<string, string>
  /** More Vitest `test` settings, over the kit's. */
  test?: Record<string, unknown>
  resolve?: { alias?: Record<string, string>; dedupe?: string[] }
}

/** The Vitest settings an app's platform tests run with. */
export function platformTests(options: PlatformTestOptions): {
  root: string
  resolve: { alias: Record<string, string>; dedupe: string[] }
  test: Record<string, unknown> & { include: string[] }
}
