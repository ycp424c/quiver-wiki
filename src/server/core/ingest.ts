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

function parseJsonResponse<T>(rawResponse: string): T {
  let json = rawResponse.trim()
  if (json.startsWith('```')) {
    json = json.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  }
  return JSON.parse(json) as T
}

export class IngestPipeline {
  constructor(
    private readonly store: WikiStore,
    private readonly search: WikiSearch,
    private readonly state: SourcesState,
    private readonly llm: LLMProvider,
    private readonly schema: string,
  ) {}

  async ingestNote(note: QuiverNote): Promise<IngestResult> {
    const existingPages = await this.store.readAllPages()
    const existingIndex = (await this.store.readIndex()) ?? ''
    const recentLogEntries = await this.store.readRecentLogEntries(8)
    const relatedResults = this.search.query(`${note.title} ${note.content.slice(0, 120)}`, 5)
    const relatedContent = await Promise.all(
      relatedResults.map(async (result) => {
        const content = await this.store.readPage(result.path)
        return content ? `--- ${result.path} ---\n${content}` : null
      }),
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

    const plan = parseJsonResponse<IngestPlanResponse>(await this.llm.chat(planningMessages))
    const plannedUpdates = plan.pagePlans.filter((page) => page.action === 'create' || page.action === 'update')

    let applyResponse: IngestApplyResponse = { pages: [], summary: plan.summary }
    if (plannedUpdates.length > 0) {
      const fullContext = await Promise.all(
        plannedUpdates.map(async (page) => {
          const currentContent = await this.store.readPage(page.path)
          return page.action === 'update'
            ? `--- ${page.path} ---\n${currentContent ?? ''}`
            : `--- ${page.path} ---\n<new page>`
        }),
      )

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

      applyResponse = parseJsonResponse<IngestApplyResponse>(await this.llm.chat(applyMessages))
    }

    const pagesAffected: string[] = []
    const pagesCreated: string[] = []
    const pagesUpdated: string[] = []

    for (const page of applyResponse.pages) {
      const currentContent = await this.store.readPage(page.path)
      if (currentContent === page.content) {
        continue
      }
      await this.store.writePage(page.path, page.content)
      pagesAffected.push(page.path)
      if (currentContent === null) {
        pagesCreated.push(page.path)
      } else {
        pagesUpdated.push(page.path)
      }
    }

    if (plan.indexSections && plan.indexSections.length > 0) {
      await this.store.rewriteIndex(plan.indexSections)
    } else if (pagesAffected.length > 0) {
      await this.store.syncIndexFromPages()
    }

    await this.store.appendStructuredLog('ingest', note.title, [
      `source: ${note.uuid}`,
      `pages: ${pagesAffected.join(', ') || 'none'}`,
      `summary: ${applyResponse.summary}`,
    ])

    this.state.markIngested('quiver', note.uuid, {
      updatedAt: note.updatedAt,
      contentHash: createHash('sha256').update(note.content).digest('hex'),
    })

    this.search.rebuild(await this.store.readAllPages())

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
