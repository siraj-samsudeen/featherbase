// The process behind `featherbase validate` (tools/featherbase.mjs). Its own
// entry, not a command of cli.ts: it must start without a database.
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { processIO, type CommandIO } from './command-io'
import { formatReport, validate } from './validate'

/** 0 when everything is valid, 1 when something is wrong, 2 when the command itself was not understood. */
export async function main(argv: string[], io: CommandIO): Promise<number> {
  const paths: string[] = []
  let since: string | undefined
  let json = false
  // Where the person ran the command: tools/featherbase.mjs starts this process in apps/server.
  let cwd = process.cwd()
  try {
    for (let i = 0; i < argv.length; i++) {
      const arg = argv[i]
      if (arg === '--json') json = true
      else if (arg.startsWith('--cwd=')) cwd = arg.slice('--cwd='.length)
      else if (arg === '--since') {
        since = argv[++i]
        if (!since) throw new Error('--since takes a commit, like --since origin/main')
      } else if (arg.startsWith('--since=')) since = arg.slice('--since='.length)
      else if (arg.startsWith('-')) throw new Error(`Unknown option ${arg}. Run featherbase validate --help`)
      else paths.push(arg)
    }
    const started = performance.now()
    const report = await validate({ paths, since, cwd })
    const seconds = Number(((performance.now() - started) / 1000).toFixed(2))
    io.out(json ? JSON.stringify({ ...report, seconds }, null, 2) : `${formatReport(report)} (${seconds}s)`)
    return report.ok ? 0 : 1
  } catch (error) {
    io.err(`Featherbase: ${(error as Error).message}`)
    return 2
  }
}

// Run as a process (`tsx src/validate-cli.ts`), not when imported by a test.
/* v8 ignore next 3 -- entry-point guard; proven by the subprocess test in tools/featherbase.test.mjs */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2), processIO))
}
