import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LLMProvider } from '../../src/server/llm/types'
import type { QuiverNote } from '../../src/server/sources/quiver'
import { IngestPipeline } from '../../src/server/core/ingest'
import { WikiSearch } from '../../src/server/core/search'
import { WikiStore } from '../../src/server/core/wiki-store'
import { SourcesState } from '../../src/server/sources-state'
import { dirnameFromMetaUrl } from '../helpers/path'

const __dirname = dirnameFromMetaUrl(import.meta.url)
const WIKI_DIR = path.join(__dirname, '../fixtures/ingest-wiki')

class QueueLLM implements LLMProvider {
  constructor(private readonly responses: string[]) {}

  async chat() {
    const response = this.responses.shift()
    if (!response) {
      throw new Error('No mock response left')
    }
    return response
  }
}

const sampleNote: QuiverNote = {
  uuid: 'test-note-1',
  title: '健身记录 2024',
  notebook: '2024 总结',
  tags: ['健身'],
  createdAt: 1700000000,
  updatedAt: 1700100000,
  content: '# 健身记录\n\n今年开始跑步，每周三次，配合力量训练。体重从 75kg 降到 70kg。',
}

beforeEach(async () => {
  await fs.rm(WIKI_DIR, { recursive: true, force: true })
  await fs.mkdir(path.join(WIKI_DIR, 'topics'), { recursive: true })
  await fs.mkdir(path.join(WIKI_DIR, 'entities'), { recursive: true })
  await fs.writeFile(path.join(WIKI_DIR, 'index.md'), '# Wiki Index\n')
})

describe('IngestPipeline', () => {
  it('ingests a note and creates wiki pages', async () => {
    const llm = new QueueLLM([
      JSON.stringify({
        pagePlans: [
          {
            path: 'topics/fitness.md',
            action: 'create',
            title: '健身',
            summary: '运动、锻炼与体重管理',
            reason: '这是全新的长期主题',
          },
        ],
        indexSections: [
          {
            title: 'Topics',
            entries: [{ title: '健身', path: 'topics/fitness.md', summary: '运动、锻炼与体重管理' }],
          },
        ],
        contradictionsDetected: [],
        summary: '计划创建健身主题页面',
      }),
      JSON.stringify({
        pages: [
          {
            path: 'topics/fitness.md',
            action: 'create',
            content:
              '# 健身\n\n## 2024 年记录\n\n每周跑步三次，搭配力量训练。体重从 75kg 降到 70kg。\n\n[[reading]]',
          },
        ],
        summary: '创建了健身主题页面',
      }),
    ])

    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    const state = SourcesState.empty()

    const pipeline = new IngestPipeline(store, search, state, llm, '你是一个知识库维护助手。')

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesAffected).toEqual(['topics/fitness.md'])
    expect(result.pagesCreated).toEqual(['topics/fitness.md'])
    expect(result.pagesUpdated).toEqual([])

    const page = await store.readPage('topics/fitness.md')
    expect(page).toContain('健身')
    expect(page).toContain('75kg')
  })
})
