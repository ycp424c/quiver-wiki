import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import MarkdownView from '../components/MarkdownView'
import Sidebar from '../components/Sidebar'
import { buildWikiBrowserHref, scrollElementToTop } from '../lib/wiki-navigation'

interface SearchResult {
  path: string
  score: number
  excerpt: string
}

interface WikiPageResponse {
  path: string
  title: string
  content: string
}

export default function WikiBrowser() {
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const pagePath = searchParams.get('page')
  const containerRef = useRef<HTMLElement | null>(null)
  const [content, setContent] = useState<string>('')
  const [title, setTitle] = useState('Index')
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SearchResult[]>([])

  useEffect(() => {
    const endpoint = pagePath ? `/api/wiki/pages/${pagePath}` : '/api/wiki/index'
    fetch(endpoint)
      .then(async (response) => response.json())
      .then((data: Partial<WikiPageResponse>) => {
        setContent(data.content ?? '')
        setTitle(data.title ?? 'Index')
        scrollElementToTop(containerRef.current)
      })
      .catch(() => {
        setContent('')
        setTitle('Index')
      })
  }, [pagePath])

  async function handleSearch() {
    if (!searchQuery.trim()) {
      setSearchResults([])
      return
    }

    const response = await fetch(`/api/wiki/search?q=${encodeURIComponent(searchQuery)}`)
    const data = (await response.json()) as { results: SearchResult[] }
    setSearchResults(data.results ?? [])
  }

  return (
    <div className="flex h-full">
      <Sidebar />
      <section ref={containerRef} className="min-w-0 flex-1 overflow-auto">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-8 py-8">
          <div className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-slate-200">
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <div>
                <p className="text-xs uppercase tracking-[0.24em] text-slate-400">Wiki Browser</p>
                <h2 className="mt-2 text-3xl font-semibold text-slate-950">{title}</h2>
                <p className="mt-2 text-sm text-slate-500">{pagePath ?? 'index.md'}</p>
              </div>
            </div>
            <div className="flex gap-3">
              <input
                type="text"
                placeholder="全文搜索 Wiki..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    void handleSearch()
                  }
                }}
                className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none transition focus:border-slate-400 focus:bg-white"
              />
              <button
                type="button"
                onClick={() => void handleSearch()}
                className="rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white"
              >
                搜索
              </button>
            </div>
          </div>

          {searchResults.length > 0 ? (
            <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <p className="mb-3 text-sm font-medium text-slate-500">搜索结果</p>
              <div className="space-y-3">
                {searchResults.map((result) => (
                  <button
                    key={result.path}
                    type="button"
                    className="block w-full rounded-2xl border border-slate-200 px-4 py-3 text-left transition hover:border-slate-400 hover:bg-slate-50"
                    onClick={() => {
                      setSearchResults([])
                      navigate(buildWikiBrowserHref(result.path))
                    }}
                  >
                    <div className="font-medium text-slate-900">{result.path}</div>
                    <div className="mt-1 text-sm text-slate-500">{result.excerpt}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          <article className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200">
            {content ? <MarkdownView content={content} /> : <p className="text-slate-400">选择页面或开始搜索。</p>}
          </article>
        </div>
      </section>
    </div>
  )
}
