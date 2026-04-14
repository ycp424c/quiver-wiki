import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  formatWikiPageUpdatedAt,
  groupWikiPagesBySection,
  initializeExpandedSections,
  toggleExpandedSection,
  type SidebarPage,
} from '../lib/wiki-sidebar'
import { buildWikiBrowserHref } from '../lib/wiki-navigation'

export default function Sidebar() {
  const [pages, setPages] = useState<SidebarPage[]>([])
  const [filter, setFilter] = useState('')
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set())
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
    return groupWikiPagesBySection(filteredPages)
  }, [filteredPages])

  useEffect(() => {
    setExpandedSections((current) => {
      if (current.size > 0) {
        return current
      }

      return initializeExpandedSections(sections.map(([section]) => section))
    })
  }, [sections])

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
            expanded={expandedSections.has(section)}
            activePage={activePage}
            onSelect={(page) => navigate(buildWikiBrowserHref(page))}
            onToggle={() => setExpandedSections((current) => toggleExpandedSection(current, section))}
          />
        ))}
      </div>
    </aside>
  )
}

function Section({
  title,
  pages,
  expanded,
  activePage,
  onSelect,
  onToggle,
}: {
  title: string
  pages: SidebarPage[]
  expanded: boolean
  activePage: string
  onSelect: (page: string) => void
  onToggle: () => void
}) {
  if (pages.length === 0) {
    return null
  }

  return (
    <section className="mb-6">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="mb-2 flex w-full items-center justify-between rounded-lg px-2 py-1 text-left text-xs font-semibold uppercase tracking-[0.24em] text-slate-400 transition hover:bg-slate-100"
      >
        <span>{title}</span>
        <span className="text-[10px]">{expanded ? '收起' : '展开'}</span>
      </button>
      {expanded ? <div className="space-y-1">
        {pages.map((page) => {
          const active = activePage === page.path
          return (
            <button
              key={page.path}
              type="button"
              onClick={() => onSelect(page.path)}
              className={`block w-full rounded-lg px-3 py-2 text-left transition ${
                active ? 'bg-slate-900 text-white' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="text-sm font-medium">{page.title}</div>
              <div className={`mt-1 text-xs ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                更新于 {formatWikiPageUpdatedAt(page.updatedAt)}
              </div>
            </button>
          )
        })}
      </div> : null}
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
