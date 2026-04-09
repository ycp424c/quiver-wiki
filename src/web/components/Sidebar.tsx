import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { buildWikiBrowserHref } from '../lib/wiki-navigation'

interface SidebarPage {
  path: string
  title: string
}

export default function Sidebar() {
  const [pages, setPages] = useState<SidebarPage[]>([])
  const [filter, setFilter] = useState('')
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const activePage = searchParams.get('page') ?? ''

  useEffect(() => {
    fetch('/api/wiki/pages')
      .then(async (response) => response.json())
      .then((data: { pages: SidebarPage[] }) => setPages(data.pages ?? []))
      .catch(() => setPages([]))
  }, [])

  const filteredPages = useMemo(
    () =>
      pages.filter((page) => {
        const keyword = filter.toLowerCase()
        return page.title.toLowerCase().includes(keyword) || page.path.toLowerCase().includes(keyword)
      }),
    [filter, pages],
  )
  const sections = useMemo(() => {
    const grouped = new Map<string, SidebarPage[]>()
    for (const page of filteredPages) {
      const [section = 'other'] = page.path.split('/')
      const bucket = grouped.get(section) ?? []
      bucket.push(page)
      grouped.set(section, bucket)
    }
    return Array.from(grouped.entries()).sort(([left], [right]) => left.localeCompare(right))
  }, [filteredPages])

  return (
    <aside className="flex h-full w-72 flex-col border-r border-slate-200 bg-white/80 backdrop-blur">
      <div className="border-b border-slate-200 px-4 py-4">
        <input
          type="text"
          placeholder="搜索页面..."
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm outline-none transition focus:border-slate-400 focus:bg-white"
        />
      </div>
      <div className="flex-1 overflow-y-auto px-3 py-4">
        {sections.map(([section, sectionPages]) => (
          <Section
            key={section}
            title={toSectionLabel(section)}
            pages={sectionPages}
            activePage={activePage}
            onSelect={(page) => navigate(buildWikiBrowserHref(page))}
          />
        ))}
      </div>
    </aside>
  )
}

function Section({
  title,
  pages,
  activePage,
  onSelect,
}: {
  title: string
  pages: SidebarPage[]
  activePage: string
  onSelect: (page: string) => void
}) {
  if (pages.length === 0) {
    return null
  }

  return (
    <section className="mb-6">
      <h2 className="mb-2 px-2 text-xs font-semibold uppercase tracking-[0.24em] text-slate-400">{title}</h2>
      <div className="space-y-1">
        {pages.map((page) => {
          const active = activePage === page.path
          return (
            <button
              key={page.path}
              type="button"
              onClick={() => onSelect(page.path)}
              className={`block w-full rounded-lg px-3 py-2 text-left text-sm transition ${
                active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {page.title}
            </button>
          )
        })}
      </div>
    </section>
  )
}

function toSectionLabel(section: string): string {
  const labels: Record<string, string> = {
    topics: '主题',
    entities: '实体',
    analyses: '分析',
    comparisons: '对比',
  }

  return labels[section] ?? section
}
