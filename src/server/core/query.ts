import type { LLMProvider, Message } from '../llm/types'
import { WikiSearch } from './search'
import { WikiStore } from './wiki-store'

interface QueryCitation {
  pages: string[]
  claim: string
}

interface QueryWriteback {
  path: string
  kind: 'update-existing' | 'create-derived-page'
  content: string
}

interface QueryLLMResponse {
  answer: string
  citations?: QueryCitation[]
  writebacks?: QueryWriteback[]
}

export interface QueryResult {
  answer: string
  references: string[]
  citations: QueryCitation[]
  pagesUpdated: string[]
  pagesCreated: string[]
}

function parseJsonResponse<T>(rawResponse: string): T {
  let json = rawResponse.trim()
  if (json.startsWith('```')) {
    json = json.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  }
  return JSON.parse(json) as T
}

export class QueryPipeline {
  constructor(
    private readonly store: WikiStore,
    private readonly search: WikiSearch,
    private readonly llm: LLMProvider,
    private readonly schema: string,
  ) {}

  async query(question: string): Promise<QueryResult> {
    const searchResults = this.search.query(question, 8)
    const references = searchResults.map((result) => result.path)
    const index = (await this.store.readIndex()) ?? ''
    const recentLogs = await this.store.readRecentLogEntries(5)
    const contexts = await Promise.all(
      searchResults.map(async (result) => {
        const content = await this.store.readPage(result.path)
        return content ? `--- ${result.path} ---\n${content}` : null
      }),
    )

    const messages: Message[] = [
      {
        role: 'system',
        content: [
          this.schema,
          '你是一个知识库查询助手。只能根据给定 Wiki 内容回答，找不到就明确说明。',
          '每个关键结论都要在回答正文中内联引用页面，例如 [topics/fitness.md]。',
          '只有当查询产生了耐久知识，才生成 writeback。',
          'writeback 中的内部链接必须使用规范 Wiki 内链，不要输出 wiki:、/query?page=、/?page= 这类前端导航链接。',
          '你必须只返回 JSON：{"answer":"带内联引用的回答","citations":[{"pages":["topics/x.md"],"claim":"结论"}],"writebacks":[{"path":"analyses/x.md","kind":"create-derived-page|update-existing","content":"完整页面内容"}]}',
          `当前 index.md：\n${index}`,
          recentLogs.length > 0
            ? `最近日志：\n${recentLogs
                .map((entry) => `- [${entry.timestamp}] ${entry.type} | ${entry.subject} :: ${entry.details.join(' ; ')}`)
                .join('\n')}`
            : '',
          contexts.filter(Boolean).length > 0 ? `相关页面：\n${contexts.filter(Boolean).join('\n\n')}` : '当前没有检索到相关页面。',
        ].join('\n\n'),
      },
      {
        role: 'user',
        content: question,
      },
    ]

    const response = parseJsonResponse<QueryLLMResponse>(
      await this.llm.chat(messages, { responseFormat: 'json_object' }),
    )
    const pagesUpdated: string[] = []
    const pagesCreated: string[] = []

    for (const writeback of response.writebacks ?? []) {
      const currentContent = await this.store.readPage(writeback.path)
      if (currentContent === writeback.content) {
        continue
      }
      await this.store.writePage(writeback.path, writeback.content)
      if (currentContent === null || writeback.kind === 'create-derived-page') {
        pagesCreated.push(writeback.path)
      } else {
        pagesUpdated.push(writeback.path)
      }
    }

    if (pagesUpdated.length > 0 || pagesCreated.length > 0) {
      await this.store.syncIndexFromPages()
      this.search.rebuild(await this.store.readAllPages())
    }

    await this.store.appendStructuredLog('query', question.slice(0, 100), [
      `pages: ${[...pagesUpdated, ...pagesCreated].join(', ') || 'none'}`,
      `references: ${references.join(', ') || 'none'}`,
      `summary: ${response.answer.slice(0, 120)}`,
    ])

    return {
      answer: response.answer,
      references,
      citations: response.citations ?? [],
      pagesUpdated,
      pagesCreated,
    }
  }
}
