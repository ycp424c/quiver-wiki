import { createHash } from 'node:crypto'
import type { LLMProvider, Message } from '../llm/types'
import type { QuiverNote } from '../sources/quiver'
import { SourcesState } from '../sources-state'
import { WikiSearch } from './search'
import { type IndexSection, WikiStore } from './wiki-store'

interface IngestApplyResponse {
  pages: Array<{
    path: string
    action: 'create' | 'update'
    content: string
  }>
  summary: string
}

interface IngestPagePlan {
  path: string
  action: 'create' | 'update' | 'no-change'
  title: string
  summary: string
  reason: string
}

interface IngestPlanResponse {
  pagePlans: IngestPagePlan[]
  indexSections?: IndexSection[]
  contradictionsDetected?: string[]
  summary: string
}

export interface IngestResult {
  noteUuid: string
  noteTitle: string
  pagesAffected: string[]
  pagesCreated: string[]
  pagesUpdated: string[]
  contradictionsDetected: string[]
  summary: string
}

type IngestProgressEmitter = (message: string) => void

const NOOP_PROGRESS_EMITTER: IngestProgressEmitter = () => {}

function createAbortError(stage: string): Error {
  const error = new Error(`[${stage}] 任务已中断`)
  error.name = 'TaskCancelledError'
  return error
}

function throwIfAborted(signal: AbortSignal | undefined, stage: string): void {
  if (signal?.aborted) {
    throw createAbortError(stage)
  }
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`
  }
  if (durationMs < 60_000) {
    return `${(durationMs / 1000).toFixed(1)}s`
  }
  const minutes = Math.floor(durationMs / 60_000)
  const seconds = Math.round((durationMs % 60_000) / 1000)
  return `${minutes}m${seconds}s`
}

async function withHeartbeat<T>(options: {
  stage: string
  emit: IngestProgressEmitter
  heartbeatMessage: string
  task: () => Promise<T>
  intervalMs?: number
  signal?: AbortSignal
}): Promise<T> {
  const startedAt = Date.now()
  const intervalMs = options.intervalMs ?? 10_000
  throwIfAborted(options.signal, options.stage)
  const timer = setInterval(() => {
    options.emit(
      `[ingest/${options.stage}] ${options.heartbeatMessage}（已耗时 ${formatDuration(Date.now() - startedAt)}）`,
    )
  }, intervalMs)
  let abortListener: (() => void) | null = null

  try {
    const taskPromise = options.task()
    if (!options.signal) {
      return await taskPromise
    }

    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortListener = () => reject(createAbortError(options.stage))
      options.signal?.addEventListener('abort', abortListener, { once: true })
    })

    return await Promise.race([taskPromise, abortPromise])
  } finally {
    if (options.signal && abortListener) {
      options.signal.removeEventListener('abort', abortListener)
    }
    clearInterval(timer)
  }
}

function parseJsonResponse<T>(rawResponse: string, stage: string): T {
  let json = rawResponse.trim()
  if (json.startsWith('```')) {
    json = json.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  }
  try {
    return JSON.parse(json) as T
  } catch (error) {
    const preview = json.replace(/\s+/g, ' ').slice(0, 240)
    throw new Error(`[${stage}] LLM 返回 JSON 解析失败: ${String(error)} | 响应预览: ${preview}`)
  }
}

export class IngestPipeline {
  constructor(
    private readonly store: WikiStore,
    private readonly search: WikiSearch,
    private readonly state: SourcesState,
    private readonly llm: LLMProvider,
    private readonly schema: string,
  ) {}

  async ingestNote(
    note: QuiverNote,
    emitProgress: IngestProgressEmitter = NOOP_PROGRESS_EMITTER,
    options?: { signal?: AbortSignal },
  ): Promise<IngestResult> {
    const signal = options?.signal
    const ingestStartedAt = Date.now()
    const emit = (stage: string, message: string) => emitProgress(`[ingest/${stage}] ${message}`)

    throwIfAborted(signal, 'start')
    emit('start', `开始处理笔记 title="${note.title}" uuid=${note.uuid}`)

    const contextStartedAt = Date.now()
    emit('context', '读取现有 Wiki 页面、index 和最近日志...')
    const [existingPages, existingIndexMaybe, recentLogEntries] = await Promise.all([
      this.store.readAllPages(),
      this.store.readIndex(),
      this.store.readRecentLogEntries(8),
    ])
    const existingIndex = existingIndexMaybe ?? ''
    emit(
      'context',
      `读取完成 pages=${existingPages.length} recentLogs=${recentLogEntries.length} indexChars=${existingIndex.length} 耗时=${formatDuration(Date.now() - contextStartedAt)}`,
    )

    const relatedStartedAt = Date.now()
    const relatedResults = this.search.query(`${note.title} ${note.content.slice(0, 120)}`, 5)
    emit('search', `检索相关页面候选 ${relatedResults.length} 条，加载全文...`)
    const relatedContent = await Promise.all(
      relatedResults.map(async (result) => {
        const content = await this.store.readPage(result.path)
        return content ? `--- ${result.path} ---\n${content}` : null
      }),
    )
    const relatedContentCount = relatedContent.filter(Boolean).length
    emit(
      'search',
      `相关页面加载完成 usable=${relatedContentCount}/${relatedResults.length} 耗时=${formatDuration(Date.now() - relatedStartedAt)}`,
    )

    const planningMessages: Message[] = [
      {
        role: 'system',
        content: [
          this.schema,
          '你是一个知识库维护助手。现在只做 ingest planning，不要直接改写页面内容。',
          `当前页面：\n${existingPages.map((page) => `- ${page.path}`).join('\n')}`,
          `当前 index.md：\n${existingIndex}`,
          recentLogEntries.length > 0
            ? `最近日志：\n${recentLogEntries
                .map((entry) => `- [${entry.timestamp}] ${entry.type} | ${entry.subject} :: ${entry.details.join(' ; ')}`)
                .join('\n')}`
            : '',
          relatedContent.filter(Boolean).length > 0
            ? `相关页面内容：\n${relatedContent.filter(Boolean).join('\n\n')}`
            : '',
          '你必须只返回 JSON：{"pagePlans":[{"path":"topics/x.md","action":"create|update|no-change","title":"页面标题","summary":"页面摘要","reason":"原因"}],"indexSections":[{"title":"Topics","entries":[{"title":"标题","path":"路径","summary":"摘要"}]}],"contradictionsDetected":["可选的冲突描述"],"summary":"摘要"}',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
      {
        role: 'user',
        content: `标题: ${note.title}\n笔记本: ${note.notebook}\n标签: ${note.tags.join(', ')}\n内容:\n${note.content}`,
      },
    ]

    const planningStartedAt = Date.now()
    emit(
      'llm-plan',
      `调用 LLM planning，noteChars=${note.content.length} relatedContext=${relatedContentCount}`,
    )
    const planningRaw = await withHeartbeat({
      stage: 'llm-plan',
      emit: emitProgress,
      heartbeatMessage: `LLM planning 仍在进行`,
      task: () => this.llm.chat(planningMessages, { signal }),
      signal,
    })
    throwIfAborted(signal, 'llm-plan')
    emit('llm-plan', `收到 planning 响应 rawChars=${planningRaw.length}，开始解析 JSON...`)
    const plan = parseJsonResponse<IngestPlanResponse>(planningRaw, 'llm-plan')
    const plannedUpdates = plan.pagePlans.filter((page) => page.action === 'create' || page.action === 'update')
    const noChangeCount = plan.pagePlans.length - plannedUpdates.length
    emit(
      'llm-plan',
      `planning 解析完成 totalPlans=${plan.pagePlans.length} updateOrCreate=${plannedUpdates.length} noChange=${noChangeCount} contradictions=${plan.contradictionsDetected?.length ?? 0} 耗时=${formatDuration(Date.now() - planningStartedAt)}`,
    )

    let applyResponse: IngestApplyResponse = { pages: [], summary: plan.summary }
    if (plannedUpdates.length > 0) {
      const applyStartedAt = Date.now()
      emit('llm-apply', `准备 apply 上下文，目标页面 ${plannedUpdates.length} 个...`)
      const fullContext = await Promise.all(
        plannedUpdates.map(async (page) => {
          const currentContent = await this.store.readPage(page.path)
          return page.action === 'update'
            ? `--- ${page.path} ---\n${currentContent ?? ''}`
            : `--- ${page.path} ---\n<new page>`
        }),
      )
      emit('llm-apply', `上下文准备完成，开始调用 LLM apply...`)

      const applyMessages: Message[] = [
        {
          role: 'system',
          content: [
            this.schema,
            '你正在执行 ingest apply。你会收到已经批准的页面更新计划和相关页面全文。',
            '只返回 JSON：{"pages":[{"path":"topics/x.md","action":"create|update","content":"完整页面内容"}],"summary":"摘要"}',
            `计划：\n${JSON.stringify(plan.pagePlans, null, 2)}`,
            `完整页面上下文：\n${fullContext.join('\n\n')}`,
          ].join('\n\n'),
        },
        {
          role: 'user',
          content: `请根据以下 source 合并更新：\n标题: ${note.title}\n笔记本: ${note.notebook}\n标签: ${note.tags.join(', ')}\n内容:\n${note.content}`,
        },
      ]

      const applyRaw = await withHeartbeat({
        stage: 'llm-apply',
        emit: emitProgress,
        heartbeatMessage: `LLM apply 仍在进行`,
        task: () => this.llm.chat(applyMessages, { signal }),
        signal,
      })
      throwIfAborted(signal, 'llm-apply')
      emit('llm-apply', `收到 apply 响应 rawChars=${applyRaw.length}，开始解析 JSON...`)
      applyResponse = parseJsonResponse<IngestApplyResponse>(applyRaw, 'llm-apply')
      emit(
        'llm-apply',
        `apply 解析完成 pages=${applyResponse.pages.length} 耗时=${formatDuration(Date.now() - applyStartedAt)}`,
      )
    } else {
      emit('llm-apply', 'planning 未要求 create/update，跳过 apply。')
    }

    const pagesAffected: string[] = []
    const pagesCreated: string[] = []
    const pagesUpdated: string[] = []

    const writeStartedAt = Date.now()
    emit('write', `开始写入阶段，候选页面 ${applyResponse.pages.length} 个`)
    for (const [index, page] of applyResponse.pages.entries()) {
      throwIfAborted(signal, 'write')
      const currentContent = await this.store.readPage(page.path)
      if (currentContent === page.content) {
        emit('write', `[${index + 1}/${applyResponse.pages.length}] ${page.path} 内容无变化，跳过`)
        continue
      }
      await this.store.writePage(page.path, page.content)
      pagesAffected.push(page.path)
      if (currentContent === null) {
        pagesCreated.push(page.path)
        emit('write', `[${index + 1}/${applyResponse.pages.length}] 已写入 ${page.path} (create)`)
      } else {
        pagesUpdated.push(page.path)
        emit('write', `[${index + 1}/${applyResponse.pages.length}] 已写入 ${page.path} (update)`)
      }
    }
    emit(
      'write',
      `写入阶段完成 affected=${pagesAffected.length} created=${pagesCreated.length} updated=${pagesUpdated.length} 耗时=${formatDuration(Date.now() - writeStartedAt)}`,
    )

    if (plan.indexSections && plan.indexSections.length > 0) {
      throwIfAborted(signal, 'index')
      emit('index', `根据 planning 输出重写 index，sections=${plan.indexSections.length}`)
      await this.store.rewriteIndex(plan.indexSections)
      emit('index', 'index 重写完成')
    } else if (pagesAffected.length > 0) {
      throwIfAborted(signal, 'index')
      emit('index', '未提供 indexSections，按现有页面自动同步 index...')
      await this.store.syncIndexFromPages()
      emit('index', 'index 自动同步完成')
    } else {
      emit('index', '本次无页面变化，跳过 index 更新')
    }

    emit('log', '写入结构化 ingest 日志到 log.md...')
    throwIfAborted(signal, 'log')
    await this.store.appendStructuredLog('ingest', note.title, [
      `source: ${note.uuid}`,
      `pages: ${pagesAffected.join(', ') || 'none'}`,
      `summary: ${applyResponse.summary}`,
    ])
    emit('log', '结构化日志写入完成')

    this.state.markIngested('quiver', note.uuid, {
      updatedAt: note.updatedAt,
      contentHash: createHash('sha256').update(note.content).digest('hex'),
    })
    emit('state', 'sources-state 内存标记已更新')

    const rebuildStartedAt = Date.now()
    throwIfAborted(signal, 'search')
    emit('search', '开始重建搜索索引...')
    const allPages = await this.store.readAllPages()
    this.search.rebuild(allPages)
    emit('search', `搜索索引重建完成 pages=${allPages.length} 耗时=${formatDuration(Date.now() - rebuildStartedAt)}`)
    emit('done', `笔记处理完成，总耗时=${formatDuration(Date.now() - ingestStartedAt)}`)

    return {
      noteUuid: note.uuid,
      noteTitle: note.title,
      pagesAffected,
      pagesCreated,
      pagesUpdated,
      contradictionsDetected: plan.contradictionsDetected ?? [],
      summary: applyResponse.summary,
    }
  }
}
