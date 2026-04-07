import type { LLMProvider, Message } from '../llm/types'
import type { StructuredLogEntry, WikiPage } from './wiki-store'
import { WikiStore } from './wiki-store'

export interface LintIssue {
  type: 'contradiction' | 'orphan' | 'stale' | 'missing-link'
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

  async run(): Promise<LintReport> {
    const pages = await this.store.readAllPages()
    const index = (await this.store.readIndex()) ?? ''
    const recentLogs = await this.store.readRecentLogEntries(10)
    const orphanIssues = pages
      .filter((page) => !index.includes(page.path))
      .map<LintIssue>((page) => ({
        type: 'orphan',
        description: `页面 ${page.path} 未被 index.md 引用`,
        pages: [page.path],
        detectionMethod: 'rule-based',
        confidence: 1,
      }))
    const existingPaths = new Set(pages.map((page) => page.path))
    const missingLinkIssues: LintIssue[] = []
    for (const page of pages) {
      const links = Array.from(page.content.matchAll(/\[\[([^\]]+)\]\]/g)).map((match) => match[1])
      for (const link of links) {
        if (this.resolveWikiLink(link, existingPaths)) {
          continue
        }
        missingLinkIssues.push({
          type: 'missing-link',
          description: `页面 ${page.path} 引用了不存在的 Wiki 页面 [[${link}]]`,
          pages: [page.path],
          detectionMethod: 'rule-based',
          confidence: 1,
        })
      }
    }
    const staleIssues = this.findStaleIssues(pages, recentLogs)

    const summaries = pages.map((page) => ({
      path: page.path,
      summary: page.content.slice(0, 160).replace(/\s+/g, ' '),
    }))

    let llmIssues: LintIssue[] = []
    try {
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
        await this.llm.chat(reviewTargetMessages),
      ).reviewTargets

      for (const target of reviewTargets) {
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
              '你是一个知识库质检助手。对指定页面做深度检查，发现矛盾、陈旧结论或缺失引用。',
              '只返回 JSON 数组：[{"type":"contradiction|missing-link|stale","description":"描述","pages":["topics/x.md"],"suggestedFix":"建议","detectionMethod":"llm-review","confidence":0.9}]',
            ].join('\n\n'),
          },
          {
            role: 'user',
            content: [`原因: ${target.reason}`, targetContent.filter(Boolean).join('\n\n')].join('\n\n'),
          },
        ]

        llmIssues.push(...parseJsonArray<LintIssue>(await this.llm.chat(detailMessages)))
      }
    } catch {
      llmIssues = []
    }

    const report: LintReport = {
      issues: [...orphanIssues, ...missingLinkIssues, ...staleIssues, ...llmIssues],
      scannedPages: pages.length,
      timestamp: new Date().toISOString(),
    }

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
            '你是一个知识库维护助手。根据问题描述和修复建议，返回修复后的完整 Markdown 页面内容，不要附加解释。',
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

  private resolveWikiLink(link: string, existingPaths: Set<string>): string | null {
    const normalized = link.trim().replace(/\s+/g, '-').toLowerCase()
    const candidates = [
      `topics/${normalized}.md`,
      `entities/${normalized}.md`,
      `analyses/${normalized}.md`,
      `comparisons/${normalized}.md`,
    ]
    return candidates.find((candidate) => existingPaths.has(candidate)) ?? null
  }

  private findStaleIssues(pages: WikiPage[], recentLogs: StructuredLogEntry[]): LintIssue[] {
    const updatedPages = this.extractUpdatedPages(recentLogs)
    const candidates = pages.map((page) => {
      const title = this.extractTitle(page)
      return {
        page,
        title,
        directory: page.path.split('/')[0] ?? '',
        maxYear: this.extractMaxYear(`${page.path}\n${title}\n${page.content}`),
        topicTokens: this.extractTopicTokens(page.path, title, page.content),
        explicitlyHistorical: /(已过时|已归档|历史记录|历史页面|superseded|obsolete)/i.test(page.content),
      }
    })

    const issues: LintIssue[] = []
    const seenPairs = new Set<string>()

    for (const older of candidates) {
      if (older.explicitlyHistorical || older.maxYear === null || older.topicTokens.length === 0) {
        continue
      }
      const olderYear = older.maxYear

      const newer = candidates
        .filter((candidate) => {
          if (candidate.page.path === older.page.path || candidate.directory !== older.directory) {
            return false
          }
          if (candidate.maxYear === null || candidate.maxYear <= olderYear) {
            return false
          }
          if (updatedPages.size > 0 && !updatedPages.has(candidate.page.path)) {
            return false
          }
          return candidate.topicTokens.some((token) => older.topicTokens.includes(token))
        })
        .sort((left, right) => (right.maxYear ?? 0) - (left.maxYear ?? 0))[0]

      if (!newer) {
        continue
      }

      const pairKey = [older.page.path, newer.page.path].sort().join('::')
      if (seenPairs.has(pairKey)) {
        continue
      }
      seenPairs.add(pairKey)

      issues.push({
        type: 'stale',
        description: `页面 ${older.page.path} 的内容年份停留在 ${olderYear}，而 ${newer.page.path} 已提供 ${newer.maxYear} 的同主题更新，可能已被 supersede`,
        pages: [older.page.path, newer.page.path],
        suggestedFix: `检查 ${older.page.path} 是否应标记为历史页面，并链接到 ${newer.page.path}`,
        detectionMethod: 'rule-based',
        confidence: updatedPages.has(newer.page.path) ? 0.92 : 0.72,
        suggestedFollowup: `核对 ${older.title} 与 ${newer.title} 是否应合并或在旧页中标明已被更新`,
      })
    }

    return issues
  }

  private extractUpdatedPages(recentLogs: StructuredLogEntry[]): Set<string> {
    const updatedPages = new Set<string>()
    for (const entry of recentLogs) {
      const pageDetail = entry.details.find((detail) => detail.startsWith('pages: '))
      if (!pageDetail) {
        continue
      }
      for (const pagePath of pageDetail
        .slice('pages: '.length)
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)) {
        if (pagePath !== 'none') {
          updatedPages.add(pagePath)
        }
      }
    }
    return updatedPages
  }

  private extractTitle(page: WikiPage): string {
    return page.content.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? page.path.split('/').pop()?.replace(/\.md$/, '') ?? page.path
  }

  private extractMaxYear(text: string): number | null {
    const years = Array.from(text.matchAll(/\b(19|20)\d{2}\b/g)).map((match) => Number(match[0]))
    if (years.length === 0) {
      return null
    }
    return Math.max(...years)
  }

  private extractTopicTokens(pagePath: string, title: string, content: string): string[] {
    const stopwords = new Set([
      'topic',
      'topics',
      'entity',
      'entities',
      'analysis',
      'analyses',
      'comparison',
      'comparisons',
      'summary',
      'plan',
      'old',
      'new',
      'record',
      'records',
      'note',
      'notes',
      '总结',
      '对比',
      '分析',
      '计划',
      '旧',
      '新',
      '记录',
      '年度',
      '历史',
      '页面',
    ])
    const rawTokens = `${pagePath}\n${title}\n${content.slice(0, 120)}`
      .toLowerCase()
      .match(/[\p{Script=Han}]{2,}|[a-z][a-z0-9-]{1,}/gu)

    return Array.from(
      new Set(
        (rawTokens ?? [])
          .map((token) => token.replace(/^-+|-+$/g, ''))
          .filter((token) => token && !stopwords.has(token) && !/^(19|20)\d{2}$/.test(token)),
      ),
    )
  }
}

function parseJsonResponse<T>(rawResponse: string): T {
  let json = rawResponse.trim()
  if (json.startsWith('```')) {
    json = json.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  }
  return JSON.parse(json) as T
}
