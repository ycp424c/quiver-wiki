export interface SidebarPage {
  path: string
  title: string
  updatedAt: number
}

export function groupWikiPagesBySection(pages: SidebarPage[]): Array<[string, SidebarPage[]]> {
  const grouped = new Map<string, SidebarPage[]>()

  for (const page of pages) {
    const [section = 'other'] = page.path.split('/')
    const bucket = grouped.get(section) ?? []
    bucket.push(page)
    grouped.set(section, bucket)
  }

  return Array.from(grouped.entries())
    .map(([section, sectionPages]) => [
      section,
      [...sectionPages].sort(
        (left, right) => right.updatedAt - left.updatedAt || left.title.localeCompare(right.title),
      ),
    ])
    .sort(([left], [right]) => left.localeCompare(right))
}

export function formatWikiPageUpdatedAt(updatedAt: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(updatedAt))
}

export function initializeExpandedSections(sections: string[]): Set<string> {
  return new Set(sections)
}

export function toggleExpandedSection(expandedSections: Set<string>, section: string): Set<string> {
  const next = new Set(expandedSections)
  if (next.has(section)) {
    next.delete(section)
    return next
  }

  next.add(section)
  return next
}
