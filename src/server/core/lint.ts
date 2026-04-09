import type { LLMProvider, Message } from '../llm/types'
import { WikiStore } from './wiki-store'
import { collectDeterministicLintIssues } from './validate-ingest'

export interface LintIssue {
  type: 'contradiction' | 'orphan' | 'stale' | 'missing-link' | 'link-format'
  description: string
  pages: string[]
  suggestedFix?: string
  detectionMethod?: 'rule-based' | 'llm-review'
  confidence?: number
  suggestedFollowup?: string
}

export interface LintReport {
  issues: LintIssue[]
  scannedPages: number
  timestamp: string
  savedReportPath?: string
}

interface LintRunOptions {
  emitProgress?: (message: string) => void
  signal?: AbortSignal
}

function createAbortError(stage: string): Error {
  const error = new Error(`[lint/${stage}] 任务已中断`)
  error.name = 'TaskCancelledError'
  return error
}

function throwIfAborted(signal: AbortSignal | undefined, stage: string): void {
  if (signal?.aborted) {
    throw createAbortError(stage)
  }
}

function isCancellationError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'TaskCancelledError' || error.name === 'AbortError')
}

function parseJsonArray<T>(rawResponse: string): T[] {
  let json = rawResponse.trim()
  if (json.startsWith('```')) {
    json = json.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  }
  return JSON.parse(json) as T[]
}

export class LintPipeline {
  constructor(
    private readonly store: WikiStore,
    private readonly llm: LLMProvider,
    private readonly schema: string,
  ) {}

  async run(options: LintRunOptions = {}): Promise<LintReport> {
    const emit = options.emitProgress ?? (() => {})
    const signal = options.signal
    throwIfAborted(signal, 'start')
    emit('读取页面、索引和最近日志...')
    const pages = await this.store.readAllPages()
    const index = (await this.store.readIndex()) ?? ''
    const recentLogs = await this.store.readRecentLogEntries(10)
    emit(`规则检查上下文就绪 pages=${pages.length} recentLogs=${recentLogs.length}`)
    throwIfAborted(signal, 'rules')
    const ruleBasedIssues = collectDeterministicLintIssues(pages, index, recentLogs).map<LintIssue>((issue) => ({
      ...issue,
      detectionMethod: 'rule-based',
    }))

    const summaries = pages.map((page) => ({
      path: page.path,
      summary: page.content.slice(0, 160).replace(/\s+/g, ' '),
    }))

    let llmIssues: LintIssue[] = []
    try {
      throwIfAborted(signal, 'llm-targets')
      emit('开始 LLM 深查目标筛选...')
      const reviewTargetMessages: Message[] = [
        {
          role: 'system',
          content: [
            this.schema,
            '你是一个知识库质检助手。请先基于目录、页面摘要和最近日志，找出值得深查的页面组。',
            '只返回 JSON：{"reviewTargets":[{"pages":["topics/x.md","topics/y.md"],"reason":"为什么需要深查"}]}',
          ].join('\n\n'),
        },
        {
          role: 'user',
          content: [
            `index.md:\n${index}`,
            `页面摘要:\n${summaries.map((item) => `- ${item.path}: ${item.summary}`).join('\n')}`,
            recentLogs.length > 0
              ? `最近日志:\n${recentLogs
                  .map((entry) => `- [${entry.timestamp}] ${entry.type} | ${entry.subject} :: ${entry.details.join(' ; ')}`)
                  .join('\n')}`
              : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
        },
      ]

      const reviewTargets = parseJsonResponse<{ reviewTargets: Array<{ pages: string[]; reason: string }> }>(
        await this.llm.chat(reviewTargetMessages, { signal, responseFormat: 'json_object' }),
      ).reviewTargets
      emit(`LLM 深查目标筛选完成 targets=${reviewTargets.length}`)

      for (const target of reviewTargets) {
        throwIfAborted(signal, 'llm-detail')
        const targetContent = await Promise.all(
          target.pages.map(async (pagePath) => {
            const content = await this.store.readPage(pagePath)
            return content ? `--- ${pagePath} ---\n${content}` : null
          }),
        )

        const detailMessages: Message[] = [
          {
            role: 'system',
            content: [
              this.schema,
              '你是一个知识库质检助手。对指定页面做深度检查，发现矛盾、陈旧结论、缺失引用或链接格式错误。',
              '只返回 JSON 数组：[{"type":"contradiction|missing-link|link-format|stale","description":"描述","pages":["topics/x.md"],"suggestedFix":"建议","detectionMethod":"llm-review","confidence":0.9}]',
            ].join('\n\n'),
          },
          {
            role: 'user',
            content: [`原因: ${target.reason}`, targetContent.filter(Boolean).join('\n\n')].join('\n\n'),
          },
        ]

        llmIssues.push(
          ...parseJsonArray<LintIssue>(
            await this.llm.chat(detailMessages, { signal, responseFormat: 'json_object' }),
          ),
        )
      }
      emit(`LLM 深查完成 issues=${llmIssues.length}`)
    } catch (error) {
      if (isCancellationError(error)) {
        throw error
      }
      llmIssues = []
      emit(`LLM 深查阶段失败，已回退为仅规则检查: ${String(error)}`)
    }

    throwIfAborted(signal, 'persist')
    const report: LintReport = {
      issues: [...ruleBasedIssues, ...llmIssues],
      scannedPages: pages.length,
      timestamp: new Date().toISOString(),
    }

    const archivePath = `reports/lint/${toSafeTimestamp(report.timestamp)}.json`
    report.savedReportPath = archivePath
    const serializedReport = JSON.stringify(report, null, 2)
    await this.store.writeArtifact(archivePath, serializedReport)
    await this.store.writeArtifact('reports/lint/latest.json', serializedReport)

    throwIfAborted(signal, 'log')
    await this.store.appendStructuredLog('lint', 'Wiki health check', [
      `pages: ${report.scannedPages}`,
      `issues: ${report.issues.length}`,
      `summary: 完成规则检查与 LLM 深查`,
    ])

    return report
  }

  async fixIssue(issue: LintIssue): Promise<void> {
    if (!issue.suggestedFix) {
      return
    }

    for (const pagePath of issue.pages) {
      const content = await this.store.readPage(pagePath)
      if (!content) {
        continue
      }

      const messages: Message[] = [
        {
          role: 'system',
          content:
            '你是一个知识库维护助手。根据问题描述和修复建议，返回修复后的完整 Markdown 页面内容，不要附加解释。内部跳转不要使用 wiki:、/query?page=、/?page= 这类前端导航链接。',
        },
        {
          role: 'user',
          content: `页面路径: ${pagePath}\n\n当前内容:\n${content}\n\n问题: ${issue.description}\n\n修复建议: ${issue.suggestedFix}`,
        },
      ]

      await this.store.writePage(pagePath, (await this.llm.chat(messages)).trim())
    }

    await this.store.syncIndexFromPages()

    await this.store.appendStructuredLog('lint-fix', issue.description, [
      `pages: ${issue.pages.join(', ')}`,
      `summary: 已根据建议修复相关页面`,
    ])
  }
}

function parseJsonResponse<T>(rawResponse: string): T {
  let json = rawResponse.trim()
  if (json.startsWith('```')) {
    json = json.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  }
  return JSON.parse(json) as T
}

function toSafeTimestamp(timestamp: string): string {
  return timestamp.replace(/:/g, '-')
}
