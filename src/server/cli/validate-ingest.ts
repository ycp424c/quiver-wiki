import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { loadConfig } from '../config'
import { validateWikiArtifacts, type ValidateWikiReport } from '../core/validate-ingest'
import { WikiStore } from '../core/wiki-store'

const execFileAsync = promisify(execFile)

interface CliOptions {
  configPath?: string
  json: boolean
  strict: boolean
  changedOnly: boolean
  paths: string[]
}

export async function runValidateIngestCli(argv = process.argv.slice(2)): Promise<number> {
  const options = parseArgs(argv)
  if (options.configPath) {
    const resolvedConfigPath = path.resolve(options.configPath)
    process.env.QUIVER_WIKI_CONFIG_PATH = resolvedConfigPath
    process.chdir(path.dirname(resolvedConfigPath))
  }

  const config = await loadConfig()
  const store = new WikiStore(config.wikiPath)
  const explicitPaths = options.changedOnly ? await resolveChangedPaths(config.wikiPath) : []
  const requestedPaths = [...explicitPaths, ...options.paths]
  const pages = await store.readAllPages()
  const index = (await store.readIndex()) ?? ''
  const log = await store.readLog()
  const logExists = (await store.readPage('log.md')) !== null
  const indexExists = (await store.readPage('index.md')) !== null
  const report = validateWikiArtifacts(pages, index, log, await store.readRecentLogEntries(20), {
    logExists,
    indexExists,
    paths: requestedPaths,
    strict: options.strict,
  })

  if (options.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    printHumanReadableReport(report)
  }

  return report.ok ? 0 : 1
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    json: false,
    strict: false,
    changedOnly: false,
    paths: [],
  }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--json') {
      options.json = true
    } else if (argument === '--strict') {
      options.strict = true
    } else if (argument === '--changed-only') {
      options.changedOnly = true
    } else if (argument === '--config') {
      options.configPath = argv[index + 1]
      index += 1
    } else if (argument === '--paths') {
      options.paths = (argv[index + 1] ?? '')
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
      index += 1
    } else {
      throw new Error(`Unknown argument: ${argument}`)
    }
  }

  return options
}

async function resolveChangedPaths(wikiPath: string): Promise<string[]> {
  const relativeWikiPath = path.relative(process.cwd(), wikiPath) || '.'
  try {
    const { stdout } = await execFileAsync('git', ['status', '--short', '--', relativeWikiPath], {
      cwd: process.cwd(),
    })
    return stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.replace(/^[A-Z?]+\s+/, ''))
      .map((filePath) => path.relative(wikiPath, path.resolve(process.cwd(), filePath)))
      .filter((filePath) => filePath !== 'index.md' && filePath !== 'log.md' && !filePath.startsWith('..'))
  } catch {
    return []
  }
}

function printHumanReadableReport(report: ValidateWikiReport): void {
  const lines = [
    report.ok ? 'validate:ingest passed' : 'validate:ingest failed',
    `checked pages: ${report.checkedPaths.length === 0 ? 'none' : report.checkedPaths.join(', ')}`,
  ]

  if (report.errors.length > 0) {
    lines.push('errors:')
    for (const issue of report.errors) {
      lines.push(`- [${issue.code}] ${issue.message}`)
    }
  }

  if (report.warnings.length > 0) {
    lines.push('warnings:')
    for (const issue of report.warnings) {
      lines.push(`- [${issue.code}] ${issue.message}`)
    }
  }

  process.stdout.write(`${lines.join('\n')}\n`)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runValidateIngestCli()
    .then((exitCode) => {
      process.exitCode = exitCode
    })
    .catch((error) => {
      console.error(error)
      process.exitCode = 1
    })
}
