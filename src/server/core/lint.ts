import type { LLMProvider, Message } from '../llm/types'
import { WikiStore } from './wiki-store'

export interface LintIssue {
  type: 'contradiction' | 'orphan' | 'stale' | 'missing-link'
  description: string
  pages: string[]
  suggestedFix?: string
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
    const orphanIssues = pages
      .filter((page) => !index.includes(page.path))
      .map<LintIssue>((page) => ({
        type: 'orphan',
        description: `页面 ${page.path} 未被 index.md 引用`,
        pages: [page.path],
      }))

    const llmIssues: LintIssue[] = []
    const batchSize = 10

    for (let indexOffset = 0; indexOffset < pages.length; indexOffset += batchSize) {
      const batch = pages.slice(indexOffset, indexOffset + batchSize)
      const messages: Message[] = [
        {
          role: 'system',
          content: [
            this.schema,
            '你是一个知识库质检助手。请检查矛盾、缺失引用和陈旧内容。',
            '只返回 JSON 数组：[{"type":"contradiction|missing-link|stale","description":"描述","pages":["topics/x.md"],"suggestedFix":"建议"}]',
          ].join('\n\n'),
        },
        {
          role: 'user',
          content: batch.map((page) => `--- ${page.path} ---\n${page.content}`).join('\n\n'),
        },
      ]

      try {
        llmIssues.push(...parseJsonArray<LintIssue>(await this.llm.chat(messages)))
      } catch {
        // Ignore malformed batch output and keep report usable.
      }
    }

    const report: LintReport = {
      issues: [...orphanIssues, ...llmIssues],
      scannedPages: pages.length,
      timestamp: new Date().toISOString(),
    }

    await this.store.appendLog(
      'lint',
      `质检完成，扫描 ${report.scannedPages} 页，发现 ${report.issues.length} 个问题`,
    )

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

    await this.store.appendLog('lint-fix', `修复: ${issue.description} | 页面: ${issue.pages.join(', ')}`)
  }
}
