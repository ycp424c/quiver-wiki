import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LLMOptions, LLMProvider } from '../../src/server/llm/types'
import { QueryPipeline } from '../../src/server/core/query'
import { WikiSearch } from '../../src/server/core/search'
import { WikiStore } from '../../src/server/core/wiki-store'
import { dirnameFromMetaUrl } from '../helpers/path'

const __dirname = dirnameFromMetaUrl(import.meta.url)
const WIKI_DIR = path.join(__dirname, '../fixtures/query-wiki')

function makeMockLLM(response: string): LLMProvider {
  return {
    async chat() {
      return response
    },
  }
}

class RecordingLLM implements LLMProvider {
  public readonly callOptions: Array<LLMOptions | undefined> = []

  constructor(private readonly response: string) {}

  async chat(_messages: never[], options?: LLMOptions): Promise<string> {
    this.callOptions.push(options)
    return this.response
  }
}

beforeEach(async () => {
  await fs.rm(WIKI_DIR, { recursive: true, force: true })
  await fs.mkdir(path.join(WIKI_DIR, 'topics'), { recursive: true })
  await fs.mkdir(path.join(WIKI_DIR, 'analyses'), { recursive: true })
  await fs.writeFile(
    path.join(WIKI_DIR, 'topics/fitness.md'),
    '# 健身\n\n2024 年每周跑步三次，搭配力量训练。\n',
  )
  await fs.writeFile(path.join(WIKI_DIR, 'index.md'), '# Wiki Index\n\n')
})

describe('QueryPipeline', () => {
  it('returns inline citations and creates derived pages from durable query insights', async () => {
    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const llm = makeMockLLM(
      JSON.stringify({
        answer: '你的 2024 健身重点是跑步与力量训练 [topics/fitness.md]。',
        citations: [
          {
            pages: ['topics/fitness.md'],
            claim: '2024 健身重点是跑步与力量训练',
          },
        ],
        writebacks: [
          {
            path: 'analyses/fitness-summary.md',
            kind: 'create-derived-page',
            content: '# 健身总结\n\n2024 年的训练重点是跑步与力量训练。\n',
          },
        ],
      }),
    )

    const pipeline = new QueryPipeline(store, search, llm, 'schema')
    const result = await pipeline.query('总结我 2024 年的健身重点')

    expect(result.answer).toContain('[topics/fitness.md]')
    expect(result.citations).toHaveLength(1)
    expect(result.pagesCreated).toEqual(['analyses/fitness-summary.md'])
    expect(await store.readPage('analyses/fitness-summary.md')).toContain('健身总结')
    await expect(store.readIndex()).resolves.toContain('[健身总结](analyses/fitness-summary.md)')
  })

  it('requests json_object mode for structured query responses', async () => {
    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const llm = new RecordingLLM(
      JSON.stringify({
        answer: '你的 2024 健身重点是跑步与力量训练 [topics/fitness.md]。',
        citations: [],
        writebacks: [],
      }),
    )

    const pipeline = new QueryPipeline(store, search, llm, 'schema')
    await pipeline.query('总结我 2024 年的健身重点')

    expect(llm.callOptions).toHaveLength(1)
    expect(llm.callOptions[0]?.responseFormat).toBe('json_object')
  })
})
