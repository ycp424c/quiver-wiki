import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { beforeEach, describe, expect, it } from 'vitest'
import { dirnameFromMetaUrl } from '../helpers/path'

const execFileAsync = promisify(execFile)
const __dirname = dirnameFromMetaUrl(import.meta.url)
const REPO_ROOT = path.resolve(__dirname, '../..')
const FIXTURE_ROOT = path.join(__dirname, '../fixtures/validate-ingest')

interface ValidatorResult {
  ok: boolean
  errors: Array<{ code: string; message: string }>
  warnings: Array<{ code: string; message: string }>
  checkedPaths: string[]
}

beforeEach(async () => {
  await fs.rm(FIXTURE_ROOT, { recursive: true, force: true })
  await fs.mkdir(path.join(FIXTURE_ROOT, 'wiki/topics'), { recursive: true })
  await fs.mkdir(path.join(FIXTURE_ROOT, 'external'), { recursive: true })
})

async function writeConfig(): Promise<string> {
  const configPath = path.join(FIXTURE_ROOT, 'config.json')
  await fs.writeFile(
    configPath,
    JSON.stringify(
      {
        llm: {
          provider: 'openai',
          model: 'gpt-4o',
          apiKey: '',
          baseUrl: 'https://api.openai.com/v1',
        },
        quiverPath: '../Quiver.qvlibrary',
        wikiPath: './wiki',
        externalPath: './external',
        port: 3000,
      },
      null,
      2,
    ),
  )
  return configPath
}

async function runValidator(args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  try {
    const result = await execFileAsync(
      process.execPath,
      ['--import', 'tsx', 'scripts/validate-ingest.ts', ...args],
      {
        cwd: REPO_ROOT,
      },
    )
    return { exitCode: 0, stdout: result.stdout, stderr: result.stderr }
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string }
    return {
      exitCode: failure.code ?? 1,
      stdout: failure.stdout ?? '',
      stderr: failure.stderr ?? '',
    }
  }
}

describe('validate-ingest CLI', () => {
  it('passes for a structurally valid wiki', async () => {
    const configPath = await writeConfig()
    await fs.writeFile(
      path.join(FIXTURE_ROOT, 'wiki/topics/fitness.md'),
      '# 健身\n\n运动与训练。\n\n相关页面：[[strength-training]]\n',
    )
    await fs.writeFile(
      path.join(FIXTURE_ROOT, 'wiki/topics/strength-training.md'),
      '# 力量训练\n\n深蹲与硬拉记录。\n',
    )
    await fs.writeFile(
      path.join(FIXTURE_ROOT, 'wiki/index.md'),
      '# Wiki Index\n\n## Topics\n- [健身](topics/fitness.md) — 运动与训练。\n- [力量训练](topics/strength-training.md) — 深蹲与硬拉记录。\n',
    )
    await fs.writeFile(
      path.join(FIXTURE_ROOT, 'wiki/log.md'),
      '# Wiki Log\n\n## [2026-04-07T12:00:00.000Z] ingest | 健身记录 2024\n- pages: topics/fitness.md, topics/strength-training.md\n- summary: 更新训练记录\n',
    )

    const result = await runValidator(['--config', configPath, '--json'])
    const payload = JSON.parse(result.stdout) as ValidatorResult

    expect(result.exitCode).toBe(0)
    expect(payload.ok).toBe(true)
    expect(payload.errors).toEqual([])
  })

  it('fails for broken links, missing index entries and malformed log sections', async () => {
    const configPath = await writeConfig()
    await fs.writeFile(
      path.join(FIXTURE_ROOT, 'wiki/topics/fitness.md'),
      '# 健身\n\n引用 [[running]]，但没有对应页面。\n',
    )
    await fs.writeFile(path.join(FIXTURE_ROOT, 'wiki/index.md'), '# Wiki Index\n\n## Topics\n')
    await fs.writeFile(path.join(FIXTURE_ROOT, 'wiki/log.md'), '# Wiki Log\n\n## malformed entry\n- pages topics/fitness.md\n')

    const result = await runValidator(['--config', configPath, '--json'])
    const payload = JSON.parse(result.stdout || '{}') as Partial<ValidatorResult>

    expect(result.exitCode).not.toBe(0)
    expect(payload.ok).toBe(false)
    expect(payload.errors?.some((issue) => issue.code === 'missing-link')).toBe(true)
    expect(payload.errors?.some((issue) => issue.code === 'orphan')).toBe(true)
    expect(payload.errors?.some((issue) => issue.code === 'invalid-log-format')).toBe(true)
  })
})
