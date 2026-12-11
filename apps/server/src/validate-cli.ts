// The process behind `featherbase validate` (tools/featherbase.mjs). Its own
// entry, not a command of cli.ts: it must start without a database.
import { formatReport, validate } from './validate'

async function main(argv: string[]) {
  const paths: string[] = []
  let since: string | undefined
  let json = false
  // Where the person ran the command: tools/featherbase.mjs starts this process in apps/server.
  let cwd = process.cwd()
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
  console.log(json ? JSON.stringify({ ...report, seconds }, null, 2) : `${formatReport(report)} (${seconds}s)`)
  return report.ok ? 0 : 1
}

main(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
  console.error(`Featherbase: ${error.message}`)
  process.exit(2)
})
