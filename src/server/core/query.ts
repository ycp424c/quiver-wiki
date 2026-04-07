import type { LLMProvider, Message } from '../llm/types'
import { WikiSearch } from './search'
import { WikiStore } from './wiki-store'

interface QueryLLMResponse {
  answer: string
  updates?: Array<{
    path: string
    content: string
  }>
}

export interface QueryResult {
  answer: string
  references: string[]
  pagesUpdated: string[]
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
          '你必须只返回 JSON：{"answer":"回答","updates":[{"path":"topics/x.md","content":"完整页面内容"}]}',
          contexts.filter(Boolean).length > 0 ? `相关页面：\n${contexts.filter(Boolean).join('\n\n')}` : '当前没有检索到相关页面。',
        ].join('\n\n'),
      },
      {
        role: 'user',
        content: question,
      },
    ]

    const response = parseJsonResponse<QueryLLMResponse>(await this.llm.chat(messages))
    const pagesUpdated: string[] = []

    for (const update of response.updates ?? []) {
      await this.store.writePage(update.path, update.content)
      pagesUpdated.push(update.path)
    }

    if (pagesUpdated.length > 0) {
      this.search.rebuild(await this.store.readAllPages())
    }

    await this.store.appendLog('query', `查询: ${question.slice(0, 100)} | 引用: ${references.join(', ')}`)

    return {
      answer: response.answer,
      references,
      pagesUpdated,
    }
  }
}
