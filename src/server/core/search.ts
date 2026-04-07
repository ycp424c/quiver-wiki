import MiniSearch from 'minisearch'

export interface SearchResult {
  path: string
  score: number
  excerpt: string
}

interface SearchDocument {
  path: string
  title: string
  content: string
}

export class WikiSearch {
  private readonly index: MiniSearch<SearchDocument>
  private docs: SearchDocument[] = []

  constructor() {
    this.index = new MiniSearch<SearchDocument>({
      fields: ['title', 'content'],
      storeFields: ['path', 'content'],
      idField: 'path',
    })
  }

  rebuild(pages: Array<{ path: string; content: string }>): void {
    this.index.removeAll()
    this.docs = pages.map((page) => ({
      path: page.path,
      title: page.path.split('/').pop()?.replace(/\.md$/, '') ?? page.path,
      content: page.content,
    }))
    if (this.docs.length > 0) {
      this.index.addAll(this.docs)
    }
  }

  query(query: string, limit = 10): SearchResult[] {
    const normalized = query.trim()
    if (!normalized) {
      return []
    }

    const miniSearchResults = this.index.search(normalized, {
      fuzzy: 0.2,
      prefix: true,
    })

    const manualMatches = this.docs
      .filter((doc) => doc.title.includes(normalized) || doc.content.includes(normalized))
      .map((doc) => ({
        path: doc.path,
        score: doc.title.includes(normalized) ? 10 : 5,
        excerpt: doc.content.slice(0, 200),
      }))

    const combined = new Map<string, SearchResult>()
    for (const result of miniSearchResults) {
      combined.set(result.id as string, {
        path: result.id as string,
        score: result.score,
        excerpt: String(result.content ?? '').slice(0, 200),
      })
    }

    for (const result of manualMatches) {
      const existing = combined.get(result.path)
      if (!existing || existing.score < result.score) {
        combined.set(result.path, result)
      }
    }

    return Array.from(combined.values())
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)
  }
}
