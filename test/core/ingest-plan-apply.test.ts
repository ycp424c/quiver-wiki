import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LLMProvider, Message } from '../../src/server/llm/types'
import type { QuiverNote } from '../../src/server/sources/quiver'
import { IngestPipeline } from '../../src/server/core/ingest'
import { WikiSearch } from '../../src/server/core/search'
import { WikiStore } from '../../src/server/core/wiki-store'
import { SourcesState } from '../../src/server/sources-state'
import { dirnameFromMetaUrl } from '../helpers/path'

const __dirname = dirnameFromMetaUrl(import.meta.url)
const WIKI_DIR = path.join(__dirname, '../fixtures/ingest-plan-apply-wiki')

const sampleNote: QuiverNote = {
  uuid: 'test-note-2',
  title: '健身补充记录',
  notebook: '2024 总结',
  tags: ['健身'],
  createdAt: 1700000000,
  updatedAt: 1700200000,
  content: '增加了深蹲训练，每周两次。',
}

class QueueLLM implements LLMProvider {
  public readonly calls: Message[][] = []

  constructor(private readonly responses: string[]) {}

  async chat(messages: Message[]): Promise<string> {
    this.calls.push(messages)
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
    '# 健身\n\n## 已有结论\n\n每周跑步三次。\n',
  )
  await fs.writeFile(path.join(WIKI_DIR, 'index.md'), '# Wiki Index\n\n')
  await fs.writeFile(path.join(WIKI_DIR, 'log.md'), '# Wiki Log\n\n')
})

describe('IngestPipeline plan/apply flow', () => {
  it('loads full page content only for planned updates before applying', async () => {
    const llm = new QueueLLM([
      JSON.stringify({
        pagePlans: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            title: '健身',
            summary: '补充深蹲训练',
            reason: '该笔记扩展了现有健身页面',
          },
        ],
        indexSections: [
          {
            title: 'Topics',
            entries: [{ title: '健身', path: 'topics/fitness.md', summary: '运动与训练' }],
          },
        ],
        contradictionsDetected: [],
        summary: '计划更新健身页面',
      }),
      JSON.stringify({
        pages: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            content: '# 健身\n\n## 已有结论\n\n每周跑步三次。\n\n## 新补充\n\n增加了深蹲训练，每周两次。\n',
          },
        ],
        summary: '已合并深蹲训练补充',
      }),
    ])

    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    const result = await pipeline.ingestNote(sampleNote)

    expect(llm.calls).toHaveLength(2)
    expect(llm.calls[1][0]?.content).toContain('--- topics/fitness.md ---')
    expect(llm.calls[1][0]?.content).toContain('每周跑步三次')
    expect(result.pagesUpdated).toEqual(['topics/fitness.md'])
    expect(result.pagesCreated).toEqual([])
  })

  it('does not rewrite unchanged pages and surfaces planned contradictions', async () => {
    const existingContent = '# 健身\n\n## 已有结论\n\n每周跑步三次。\n'
    const llm = new QueueLLM([
      JSON.stringify({
        pagePlans: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            title: '健身',
            summary: '已有内容已覆盖新笔记',
            reason: '该笔记只是重复确认现有结论',
          },
        ],
        contradictionsDetected: ['新笔记与旧页面对力量训练频率的描述仍需确认'],
        summary: '计划检查现有页面但无需结构变更',
      }),
      JSON.stringify({
        pages: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            content: existingContent,
          },
        ],
        summary: '现有页面无需改写',
      }),
    ])

    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesAffected).toEqual([])
    expect(result.pagesUpdated).toEqual([])
    expect(result.pagesCreated).toEqual([])
    expect(result.contradictionsDetected).toEqual(['新笔记与旧页面对力量训练频率的描述仍需确认'])
    await expect(store.readPage('topics/fitness.md')).resolves.toBe(existingContent)
  })
})
