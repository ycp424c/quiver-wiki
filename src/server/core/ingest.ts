import { createHash } from 'node:crypto'
import type { LLMProvider, Message } from '../llm/types'
import type { QuiverNote } from '../sources/quiver'
import { SourcesState } from '../sources-state'
import { WikiSearch } from './search'
import { WikiStore } from './wiki-store'

interface IngestLLMResponse {
  pages: Array<{
    path: string
    action: 'create' | 'update'
    content: string
  }>
  indexEntry?: string
  summary: string
}

export interface IngestResult {
  noteUuid: string
  noteTitle: string
  pagesAffected: string[]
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
    const relatedResults = this.search.query(`${note.title} ${note.content.slice(0, 120)}`, 5)
    const relatedContent = await Promise.all(
      relatedResults.map(async (result) => {
        const content = await this.store.readPage(result.path)
        return content ? `--- ${result.path} ---\n${content}` : null
      }),
    )

    const messages: Message[] = [
      {
        role: 'system',
        content: [
          this.schema,
          '你是一个知识库维护助手。根据输入笔记和现有 Wiki 决定如何更新页面。',
          `当前页面：\n${existingPages.map((page) => `- ${page.path}`).join('\n')}`,
          `当前 index.md：\n${existingIndex}`,
          relatedContent.filter(Boolean).length > 0
            ? `相关页面内容：\n${relatedContent.filter(Boolean).join('\n\n')}`
            : '',
          '你必须只返回 JSON：{"pages":[{"path":"topics/x.md","action":"create|update","content":"完整页面内容"}],"indexEntry":"可选的新目录行","summary":"摘要"}',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
      {
        role: 'user',
        content: `标题: ${note.title}\n笔记本: ${note.notebook}\n标签: ${note.tags.join(', ')}\n内容:\n${note.content}`,
      },
    ]

    const response = parseJsonResponse<IngestLLMResponse>(await this.llm.chat(messages))
    const pagesAffected: string[] = []

    for (const page of response.pages) {
      await this.store.writePage(page.path, page.content)
      pagesAffected.push(page.path)
    }

    if (response.indexEntry) {
      const currentIndex = (await this.store.readIndex()) ?? '# Wiki Index\n'
      const nextIndex = currentIndex.includes(response.indexEntry)
        ? currentIndex
        : `${currentIndex.trimEnd()}\n${response.indexEntry}\n`
      await this.store.writeIndex(nextIndex)
    }

    await this.store.appendLog(
      'ingest',
      `${response.summary} | 源: ${note.title} | 影响页面: ${pagesAffected.join(', ')}`,
    )

    this.state.markIngested('quiver', note.uuid, {
      updatedAt: note.updatedAt,
      contentHash: createHash('sha256').update(note.content).digest('hex'),
    })

    this.search.rebuild(await this.store.readAllPages())

    return {
      noteUuid: note.uuid,
      noteTitle: note.title,
      pagesAffected,
      summary: response.summary,
    }
  }
}
