import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LLMOptions, LLMProvider, Message } from '../../src/server/llm/types'
import { LintPipeline } from '../../src/server/core/lint'
import { WikiStore } from '../../src/server/core/wiki-store'
import { dirnameFromMetaUrl } from '../helpers/path'

const __dirname = dirnameFromMetaUrl(import.meta.url)
const WIKI_DIR = path.join(__dirname, '../fixtures/lint-wiki')

class QueueLLM implements LLMProvider {
  public readonly callOptions: Array<LLMOptions | undefined> = []

  constructor(private readonly responses: string[]) {}

  async chat(_messages: Message[], options?: LLMOptions): Promise<string> {
    this.callOptions.push(options)
    const response = this.responses.shift()
    if (!response) {
      throw new Error('No mock response left')
    }
    return response
  }
}

beforeEach(async () => {
  await fs.rm(WIKI_DIR, { recursive: true, force: true })
  await fs.mkdir(path.join(WIKI_DIR, 'topics'), { recursive: true })
  await fs.writeFile(
    path.join(WIKI_DIR, 'topics/fitness.md'),
    '# 健身\n\n引用 [[running]]，但没有对应页面。\n',
  )
  await fs.writeFile(
    path.join(WIKI_DIR, 'topics/old-plan.md'),
    '# 旧计划\n\n2023 年的计划仍然写着每周只跑一次。\n',
  )
  await fs.writeFile(
    path.join(WIKI_DIR, 'index.md'),
    '# Wiki Index\n\n## Topics\n- [健身](topics/fitness.md) — 运动与训练\n',
  )
  await fs.writeFile(
    path.join(WIKI_DIR, 'log.md'),
    '# Wiki Log\n\n## [2026-04-07T12:00:00.000Z] ingest | 健身记录 2024\n- pages: topics/fitness.md, topics/old-plan.md\n',
  )
})

describe('LintPipeline', () => {
  it('combines deterministic checks with targeted llm review', async () => {
    const store = new WikiStore(WIKI_DIR)
    const llm = new QueueLLM([
      JSON.stringify({
        reviewTargets: [
          {
            pages: ['topics/fitness.md', 'topics/old-plan.md'],
            reason: '同一主题可能存在更新后的冲突结论',
          },
        ],
      }),
      JSON.stringify([
        {
          type: 'contradiction',
          description: '旧计划与新版健身记录对训练频率的描述不一致',
          pages: ['topics/fitness.md', 'topics/old-plan.md'],
          suggestedFix: '将旧计划标记为已过时，并链接到新总结',
          detectionMethod: 'llm-review',
          confidence: 0.91,
        },
      ]),
    ])

    const pipeline = new LintPipeline(store, llm, 'schema')
    const report = await pipeline.run()

    expect(report.issues.some((issue) => issue.type === 'orphan')).toBe(true)
    expect(report.issues.some((issue) => issue.type === 'missing-link')).toBe(true)
    expect(report.issues.some((issue) => issue.type === 'contradiction')).toBe(true)
    expect(report.savedReportPath).toMatch(/^reports\/lint\/.+\.json$/)

    const persistedReport = JSON.parse(
      await fs.readFile(path.join(WIKI_DIR, report.savedReportPath), 'utf8'),
    ) as typeof report
    expect(persistedReport).toMatchObject({
      savedReportPath: report.savedReportPath,
      issues: expect.arrayContaining([
        expect.objectContaining({
          type: 'contradiction',
          suggestedFix: '将旧计划标记为已过时，并链接到新总结',
        }),
      ]),
    })

    const latestReport = JSON.parse(
      await fs.readFile(path.join(WIKI_DIR, 'reports/lint/latest.json'), 'utf8'),
    ) as typeof report
    expect(latestReport.savedReportPath).toBe(report.savedReportPath)
    expect(llm.callOptions[0]?.responseFormat).toBe('json_object')
    expect(llm.callOptions[1]?.responseFormat).toBe('json_object')
  })

  it('detects obviously superseded year-specific pages with rule-based lint', async () => {
    await fs.writeFile(
      path.join(WIKI_DIR, 'topics/fitness-2023.md'),
      '# 健身 2023\n\n2023 年每周只跑一次。\n',
    )
    await fs.writeFile(
      path.join(WIKI_DIR, 'topics/fitness-2024.md'),
      '# 健身 2024\n\n2024 年每周跑步三次，并增加力量训练。\n',
    )
    await fs.writeFile(
      path.join(WIKI_DIR, 'index.md'),
      '# Wiki Index\n\n## Topics\n- [健身](topics/fitness.md) — 运动与训练\n- [健身 2023](topics/fitness-2023.md) — 旧年度记录\n- [健身 2024](topics/fitness-2024.md) — 新年度记录\n',
    )
    await fs.writeFile(
      path.join(WIKI_DIR, 'log.md'),
      '# Wiki Log\n\n## [2026-04-07T12:00:00.000Z] ingest | 健身记录 2024\n- pages: topics/fitness-2024.md\n',
    )

    const store = new WikiStore(WIKI_DIR)
    const llm = new QueueLLM([JSON.stringify({ reviewTargets: [] })])

    const pipeline = new LintPipeline(store, llm, 'schema')
    const report = await pipeline.run()

    expect(report.issues).toContainEqual(
      expect.objectContaining({
        type: 'stale',
        pages: ['topics/fitness-2023.md', 'topics/fitness-2024.md'],
        detectionMethod: 'rule-based',
      }),
    )
  })
})
