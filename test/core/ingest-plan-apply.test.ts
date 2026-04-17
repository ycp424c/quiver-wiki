import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { LLMOptions, LLMProvider, LLMStreamChunk, Message } from '../../src/server/llm/types'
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

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)

    const onAbort = () => {
      cleanup()
      reject(new Error('aborted'))
    }

    const cleanup = () => {
      clearTimeout(timer)
      if (signal) {
        signal.removeEventListener('abort', onAbort)
      }
    }

    if (signal?.aborted) {
      cleanup()
      reject(new Error('aborted'))
      return
    }

    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

class QueueLLM implements LLMProvider {
  public readonly calls: Message[][] = []
  public readonly callOptions: Array<LLMOptions | undefined> = []

  constructor(private readonly responses: string[]) {}

  async chat(messages: Message[], options?: LLMOptions): Promise<string> {
    this.calls.push(messages)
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

  it('truncates oversized planning/apply contexts under budget', async () => {
    const longIndex = `# Wiki Index\n\n${Array.from({ length: 800 }, (_, i) => `- [P${i}](topics/p${i}.md)`).join('\n')}\n`
    const longPageBody = `# 长页面\n\n${'这是一段很长的上下文。'.repeat(1500)}`
    await fs.writeFile(path.join(WIKI_DIR, 'index.md'), longIndex)
    await fs.writeFile(path.join(WIKI_DIR, 'topics/fitness.md'), longPageBody)

    for (let i = 0; i < 300; i += 1) {
      await fs.writeFile(path.join(WIKI_DIR, 'topics', `p${i}.md`), `# P${i}\n\n${'内容'.repeat(120)}`)
    }

    const hugeNote: QuiverNote = {
      ...sampleNote,
      uuid: 'huge-note',
      title: '超长健身补充',
      content: `# 超长笔记\n\n${'深蹲与跑步细节。'.repeat(3000)}`,
    }

    const llm = new QueueLLM([
      JSON.stringify({
        pagePlans: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            title: '健身',
            summary: '压缩上下文后依然可更新',
            reason: '测试预算截断行为',
          },
        ],
        contradictionsDetected: [],
        summary: '计划更新页面',
      }),
      JSON.stringify({
        pages: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            content: '# 健身\n\n已更新\n',
          },
        ],
        summary: '更新完成',
      }),
    ])

    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema', {
      contextWindowTokens: 2048,
    })

    await pipeline.ingestNote(hugeNote)

    expect(llm.calls).toHaveLength(2)
    const planningSystem = llm.calls[0][0]?.content ?? ''
    const planningUser = llm.calls[0][1]?.content ?? ''
    const applySystem = llm.calls[1][0]?.content ?? ''
    const applyUser = llm.calls[1][1]?.content ?? ''

    expect(planningSystem).toContain('因上下文预算省略')
    expect(planningSystem).toContain('[TRUNCATED]')
    expect(planningUser).toContain('[TRUNCATED]')
    expect(applySystem).toContain('[TRUNCATED]')
    expect(applyUser).toContain('[TRUNCATED]')
  })

  it('splits apply stage into multiple batches when many pages are planned', async () => {
    await fs.writeFile(path.join(WIKI_DIR, 'topics', 'fitness-2.md'), '# 健身2\n\n旧内容\n')
    await fs.writeFile(path.join(WIKI_DIR, 'topics', 'fitness-3.md'), '# 健身3\n\n旧内容\n')
    await fs.writeFile(path.join(WIKI_DIR, 'topics', 'fitness-4.md'), '# 健身4\n\n旧内容\n')

    class BatchAwareLLM implements LLMProvider {
      public readonly calls: Message[][] = []

      async chat(messages: Message[]): Promise<string> {
        this.calls.push(messages)
        const systemPrompt = messages[0]?.content ?? ''
        if (systemPrompt.includes('ingest planning')) {
          return JSON.stringify({
            pagePlans: [
              {
                path: 'topics/fitness.md',
                action: 'update',
                title: '健身',
                summary: '更新 1',
                reason: '批次测试',
              },
              {
                path: 'topics/fitness-2.md',
                action: 'update',
                title: '健身 2',
                summary: '更新 2',
                reason: '批次测试',
              },
              {
                path: 'topics/fitness-3.md',
                action: 'update',
                title: '健身 3',
                summary: '更新 3',
                reason: '批次测试',
              },
              {
                path: 'topics/fitness-4.md',
                action: 'update',
                title: '健身 4',
                summary: '更新 4',
                reason: '批次测试',
              },
            ],
            contradictionsDetected: [],
            summary: '需要分批更新',
          })
        }

        if (systemPrompt.includes('topics/fitness-4.md')) {
          return JSON.stringify({
            pages: [
              {
                path: 'topics/fitness-4.md',
                action: 'update',
                content: '# 健身4\n\n批次 2\n',
              },
            ],
            summary: '第二批完成',
          })
        }

        return JSON.stringify({
          pages: [
            {
              path: 'topics/fitness.md',
              action: 'update',
              content: '# 健身\n\n批次 1\n',
            },
            {
              path: 'topics/fitness-2.md',
              action: 'update',
              content: '# 健身2\n\n批次 1\n',
            },
            {
              path: 'topics/fitness-3.md',
              action: 'update',
              content: '# 健身3\n\n批次 1\n',
            },
          ],
          summary: '第一批完成',
        })
      }
    }

    const llm = new BatchAwareLLM()

    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    const result = await pipeline.ingestNote(sampleNote)

    expect(llm.calls).toHaveLength(3)
    const applySystemPrompts = llm.calls.slice(1).map((call) => call[0]?.content ?? '')
    expect(applySystemPrompts.some((content) => content.includes('--- topics/fitness-4.md ---'))).toBe(true)
    expect(
      applySystemPrompts.some(
        (content) => content.includes('--- topics/fitness.md ---') && content.includes('--- topics/fitness-3.md ---'),
      ),
    ).toBe(true)
    expect(result.pagesUpdated).toEqual([
      'topics/fitness.md',
      'topics/fitness-2.md',
      'topics/fitness-3.md',
      'topics/fitness-4.md',
    ])
  })

  it('runs apply batches in parallel with default concurrency', async () => {
    await fs.writeFile(path.join(WIKI_DIR, 'topics', 'fitness-2.md'), '# 健身2\n\n旧内容\n')
    await fs.writeFile(path.join(WIKI_DIR, 'topics', 'fitness-3.md'), '# 健身3\n\n旧内容\n')
    await fs.writeFile(path.join(WIKI_DIR, 'topics', 'fitness-4.md'), '# 健身4\n\n旧内容\n')

    class ConcurrencyProbeLLM implements LLMProvider {
      public applyInFlight = 0
      public maxApplyInFlight = 0
      public readonly calls: Message[][] = []

      async chat(messages: Message[]): Promise<string> {
        this.calls.push(messages)
        const systemPrompt = messages[0]?.content ?? ''
        const isPlanning = systemPrompt.includes('ingest planning')
        if (isPlanning) {
          return JSON.stringify({
            pagePlans: [
              {
                path: 'topics/fitness.md',
                action: 'update',
                title: '健身',
                summary: '更新 1',
                reason: '并行测试',
              },
              {
                path: 'topics/fitness-2.md',
                action: 'update',
                title: '健身 2',
                summary: '更新 2',
                reason: '并行测试',
              },
              {
                path: 'topics/fitness-3.md',
                action: 'update',
                title: '健身 3',
                summary: '更新 3',
                reason: '并行测试',
              },
              {
                path: 'topics/fitness-4.md',
                action: 'update',
                title: '健身 4',
                summary: '更新 4',
                reason: '并行测试',
              },
            ],
            contradictionsDetected: [],
            summary: '计划并行更新',
          })
        }

        this.applyInFlight += 1
        this.maxApplyInFlight = Math.max(this.maxApplyInFlight, this.applyInFlight)
        await new Promise((resolve) => setTimeout(resolve, 60))
        this.applyInFlight -= 1

        if (systemPrompt.includes('topics/fitness-4.md')) {
          return JSON.stringify({
            pages: [
              {
                path: 'topics/fitness-4.md',
                action: 'update',
                content: '# 健身4\n\n并行批次\n',
              },
            ],
            summary: '批次 B',
          })
        }

        return JSON.stringify({
          pages: [
            {
              path: 'topics/fitness.md',
              action: 'update',
              content: '# 健身\n\n并行批次\n',
            },
            {
              path: 'topics/fitness-2.md',
              action: 'update',
              content: '# 健身2\n\n并行批次\n',
            },
            {
              path: 'topics/fitness-3.md',
              action: 'update',
              content: '# 健身3\n\n并行批次\n',
            },
          ],
          summary: '批次 A',
        })
      }
    }

    const llm = new ConcurrencyProbeLLM()
    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesUpdated).toEqual([
      'topics/fitness.md',
      'topics/fitness-2.md',
      'topics/fitness-3.md',
      'topics/fitness-4.md',
    ])
    expect(llm.calls).toHaveLength(3)
    expect(llm.maxApplyInFlight).toBeGreaterThanOrEqual(2)
  })

  it('retries apply once when JSON is truncated and sends explicit maxTokens', async () => {
    const llm = new QueueLLM([
      JSON.stringify({
        pagePlans: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            title: '健身',
            summary: '补充深蹲训练',
            reason: '测试 JSON 截断重试',
          },
        ],
        contradictionsDetected: [],
        summary: '计划更新页面',
      }),
      '```json\n{"pages":[{"path":"topics/fitness.md","action":"update","content":"# 健身\\n\\n',
      JSON.stringify({
        pages: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            content: '# 健身\n\n重试成功\n',
          },
        ],
        summary: '重试后完成',
      }),
    ])

    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesUpdated).toEqual(['topics/fitness.md'])
    expect(llm.calls).toHaveLength(3)
    expect((llm.callOptions[0]?.maxTokens ?? 0)).toBeGreaterThan(4096)
    expect((llm.callOptions[1]?.maxTokens ?? 0)).toBeGreaterThan(4096)
    expect((llm.callOptions[2]?.maxTokens ?? 0)).toBeGreaterThan(4096)
    expect(llm.callOptions[0]?.responseFormat).toBe('json_object')
    expect(llm.callOptions[1]?.responseFormat).toBe('json_object')
    expect(llm.callOptions[2]?.responseFormat).toBe('json_object')
  })

  it('splits apply batches after truncated JSON so all planned pages still complete', async () => {
    await fs.writeFile(
      path.join(WIKI_DIR, 'topics/fitness-2.md'),
      '# 健身2\n\n## 已有结论\n\n保持拉伸。\n',
    )

    const llm = new QueueLLM([
      JSON.stringify({
        pagePlans: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            title: '健身',
            summary: '补充深蹲训练',
            reason: '测试 apply 截断后拆批',
          },
          {
            path: 'topics/fitness-2.md',
            action: 'update',
            title: '健身2',
            summary: '补充拉伸训练',
            reason: '测试 apply 截断后拆批',
          },
        ],
        contradictionsDetected: [],
        summary: '计划更新两个页面',
      }),
      '```json\n{"pages":[{"path":"topics/fitness.md","action":"update","content":"# 健身\\n\\n',
      JSON.stringify({
        pages: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            content: '# 健身\n\n拆批后第一页完成\n',
          },
        ],
        summary: '第一页完成',
      }),
      JSON.stringify({
        pages: [
          {
            path: 'topics/fitness-2.md',
            action: 'update',
            content: '# 健身2\n\n拆批后第二页完成\n',
          },
        ],
        summary: '第二页完成',
      }),
    ])

    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesUpdated).toEqual(['topics/fitness.md', 'topics/fitness-2.md'])
    expect(llm.calls).toHaveLength(4)
  })

  it('requests a larger apply maxTokens budget for oversized page rewrites', async () => {
    const largeExistingPage = `# 游戏设计\n\n${'游戏体验记录与设计反思。'.repeat(4200)}\n`
    await fs.writeFile(path.join(WIKI_DIR, 'topics', 'gaming.md'), largeExistingPage)

    class LargePageBudgetLLM implements LLMProvider {
      public readonly callOptions: Array<LLMOptions | undefined> = []

      async chat(messages: Message[], options?: LLMOptions): Promise<string> {
        this.callOptions.push(options)
        const systemPrompt = messages[0]?.content ?? ''
        if (systemPrompt.includes('ingest planning')) {
          return JSON.stringify({
            pagePlans: [
              {
                path: 'topics/gaming.md',
                action: 'update',
                title: '游戏设计',
                summary: '补充大型页面内容',
                reason: '验证 apply 输出预算会随页面体积放大',
              },
            ],
            contradictionsDetected: [],
            summary: '计划更新大型页面',
          })
        }

        if ((options?.maxTokens ?? 0) < 45_000) {
          return '```json\n{"pages":[{"path":"topics/gaming.md","action":"update","content":"# 游戏设计\\n\\n'
        }

        return JSON.stringify({
          pages: [
            {
              path: 'topics/gaming.md',
              action: 'update',
              content: `${largeExistingPage}\n## 新补充\n\n新增一条大型页面更新验证。\n`,
            },
          ],
          summary: '大型页面更新完成',
        })
      }
    }

    const llm = new LargePageBudgetLLM()
    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesUpdated).toEqual(['topics/gaming.md'])
    expect((llm.callOptions[1]?.maxTokens ?? 0)).toBeGreaterThanOrEqual(45_000)
  })

  it('retries planning when streaming first token exceeds timeout', async () => {
    class StreamOnlyLLM implements LLMProvider {
      public planningAttempts = 0
      public applyAttempts = 0

      async chat(): Promise<string> {
        throw new Error('chat fallback should not be used')
      }

      async *streamChat(messages: Message[], options?: LLMOptions): AsyncIterable<string> {
        const systemPrompt = messages[0]?.content ?? ''
        if (systemPrompt.includes('ingest planning')) {
          this.planningAttempts += 1
          if (this.planningAttempts === 1) {
            await waitWithAbort(80, options?.signal)
            yield JSON.stringify({
              pagePlans: [],
              contradictionsDetected: [],
              summary: 'should timeout before this payload',
            })
            return
          }

          yield JSON.stringify({
            pagePlans: [
              {
                path: 'topics/fitness.md',
                action: 'update',
                title: '健身',
                summary: '超时后重试成功',
                reason: '首 token 超时重试',
              },
            ],
            contradictionsDetected: [],
            summary: 'planning retry ok',
          })
          return
        }

        this.applyAttempts += 1
        yield JSON.stringify({
          pages: [
            {
              path: 'topics/fitness.md',
              action: 'update',
              content: '# 健身\n\nstream retry success\n',
            },
          ],
          summary: 'apply ok',
        })
      }
    }

    const llm = new StreamOnlyLLM()
    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(
      store,
      search,
      state,
      llm,
      'schema',
      {
        contextWindowTokens: 2048,
        llmTimeouts: {
          firstTokenMs: 20,
          idleTokenMs: 80,
          planningHardMs: 200,
          applyHardMs: 200,
        },
      },
    )

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesUpdated).toEqual(['topics/fitness.md'])
    expect(llm.planningAttempts).toBeGreaterThanOrEqual(2)
    expect(llm.applyAttempts).toBe(1)
  })

  it('persists llm latency stats with p95 after ingest', async () => {
    const llm = new QueueLLM([
      JSON.stringify({
        pagePlans: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            title: '健身',
            summary: '用于统计测试',
            reason: '统计',
          },
        ],
        contradictionsDetected: [],
        summary: 'planning',
      }),
      JSON.stringify({
        pages: [
          {
            path: 'topics/fitness.md',
            action: 'update',
            content: '# 健身\n\nstats\n',
          },
        ],
        summary: 'apply',
      }),
    ])

    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    await pipeline.ingestNote(sampleNote)

    const rawStats = await store.readArtifact('runtime/ingest-llm-latency.json')
    expect(rawStats).not.toBeNull()
    const stats = JSON.parse(rawStats ?? '{}') as {
      stages?: Record<string, { count?: number; p95Ms?: number }>
    }
    expect((stats.stages?.planning?.count ?? 0)).toBeGreaterThan(0)
    expect((stats.stages?.planning?.p95Ms ?? 0)).toBeGreaterThan(0)
    expect((stats.stages?.apply?.count ?? 0)).toBeGreaterThan(0)
    expect((stats.stages?.apply?.p95Ms ?? 0)).toBeGreaterThan(0)
  })

  it('treats reasoning chunks as stream activity to avoid first-token timeout', async () => {
    class ReasoningKeepAliveLLM implements LLMProvider {
      public planningAttempts = 0

      async chat(): Promise<string> {
        throw new Error('chat fallback should not be used')
      }

      async *streamChat(messages: Message[], options?: LLMOptions): AsyncIterable<string | LLMStreamChunk> {
        const systemPrompt = messages[0]?.content ?? ''
        if (systemPrompt.includes('ingest planning')) {
          this.planningAttempts += 1
          await waitWithAbort(10, options?.signal)
          yield { reasoning: 'thinking-1' }
          await waitWithAbort(10, options?.signal)
          yield { reasoning: 'thinking-2' }
          await waitWithAbort(10, options?.signal)
          yield JSON.stringify({
            pagePlans: [
              {
                path: 'topics/fitness.md',
                action: 'update',
                title: '健身',
                summary: 'reasoning 保活成功',
                reason: 'reasoning chunk should count as activity',
              },
            ],
            contradictionsDetected: [],
            summary: 'planning ok',
          })
          return
        }

        yield JSON.stringify({
          pages: [
            {
              path: 'topics/fitness.md',
              action: 'update',
              content: '# 健身\n\nreasoning keepalive\n',
            },
          ],
          summary: 'apply ok',
        })
      }
    }

    const llm = new ReasoningKeepAliveLLM()
    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema', {
      contextWindowTokens: 2048,
      llmTimeouts: {
        firstTokenMs: 12,
        idleTokenMs: 50,
        planningHardMs: 300,
        applyHardMs: 300,
      },
    })

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesUpdated).toEqual(['topics/fitness.md'])
    expect(llm.planningAttempts).toBe(1)
  })

  it('falls back to non-stream chat when stream ends with empty content', async () => {
    class StreamEmptyFallbackLLM implements LLMProvider {
      public streamCalls = 0
      public chatCalls = 0

      async chat(messages: Message[]): Promise<string> {
        this.chatCalls += 1
        const systemPrompt = messages[0]?.content ?? ''
        if (systemPrompt.includes('ingest planning')) {
          return JSON.stringify({
            pagePlans: [
              {
                path: 'topics/fitness.md',
                action: 'update',
                title: '健身',
                summary: 'fallback planning',
                reason: 'stream empty fallback to chat',
              },
            ],
            contradictionsDetected: [],
            summary: 'planning fallback ok',
          })
        }
        return JSON.stringify({
          pages: [
            {
              path: 'topics/fitness.md',
              action: 'update',
              content: '# 健身\n\nfallback chat\n',
            },
          ],
          summary: 'apply fallback ok',
        })
      }

      async *streamChat(): AsyncIterable<string | LLMStreamChunk> {
        this.streamCalls += 1
        return
      }
    }

    const llm = new StreamEmptyFallbackLLM()
    const store = new WikiStore(WIKI_DIR)
    const search = new WikiSearch()
    search.rebuild(await store.readAllPages())
    const state = SourcesState.empty()
    const pipeline = new IngestPipeline(store, search, state, llm, 'schema')

    const result = await pipeline.ingestNote(sampleNote)

    expect(result.pagesUpdated).toEqual(['topics/fitness.md'])
    expect(llm.streamCalls).toBeGreaterThanOrEqual(2)
    expect(llm.chatCalls).toBeGreaterThanOrEqual(2)
  })
})
