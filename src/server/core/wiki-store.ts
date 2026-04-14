import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

export interface WikiPage {
  path: string
  content: string
}

export interface WikiPageSummary {
  path: string
  title: string
  updatedAt: number
}

export interface IndexSection {
  title: string
  entries: Array<{
    title: string
    path: string
    summary: string
  }>
}

export interface StructuredLogEntry {
  timestamp: string
  type: string
  subject: string
  details: string[]
}

const SECTION_TITLES: Record<string, string> = {
  topics: 'Topics',
  entities: 'Entities',
  analyses: 'Analyses',
  comparisons: 'Comparisons',
}

export class WikiStore {
  constructor(private readonly wikiDir: string) {}

  async readPage(pagePath: string): Promise<string | null> {
    try {
      return await fs.readFile(path.join(this.wikiDir, pagePath), 'utf8')
    } catch {
      return null
    }
  }

  async writePage(pagePath: string, content: string): Promise<void> {
    const fullPath = path.join(this.wikiDir, pagePath)
    await fs.mkdir(path.dirname(fullPath), { recursive: true })
    await fs.writeFile(fullPath, content)
  }

  async writeArtifact(relativePath: string, content: string): Promise<void> {
    const fullPath = path.join(this.wikiDir, relativePath)
    await fs.mkdir(path.dirname(fullPath), { recursive: true })
    await fs.writeFile(fullPath, content)
  }

  async readArtifact(relativePath: string): Promise<string | null> {
    try {
      return await fs.readFile(path.join(this.wikiDir, relativePath), 'utf8')
    } catch {
      return null
    }
  }

  async listArtifacts(relativeDir = ''): Promise<string[]> {
    const artifactRoot = path.join(this.wikiDir, relativeDir)
    const artifacts = await this.collectFiles(artifactRoot, relativeDir)
    return artifacts.sort()
  }

  async listPages(): Promise<string[]> {
    const pages = await this.collectMarkdownFiles(this.wikiDir)
    return pages
      .filter((pagePath) => pagePath !== 'index.md' && pagePath !== 'log.md')
      .sort()
  }

  async readAllPages(): Promise<WikiPage[]> {
    const pagePaths = await this.listPages()
    const results = await Promise.all(
      pagePaths.map(async (pagePath) => ({
        path: pagePath,
        content: (await this.readPage(pagePath)) ?? '',
      })),
    )

    return results.filter((page) => page.content !== '')
  }

  async listPageSummaries(): Promise<WikiPageSummary[]> {
    const pagePaths = await this.listPages()
    const summaries = await Promise.all(
      pagePaths.map(async (pagePath) => {
        const [content, stat] = await Promise.all([
          this.readPage(pagePath),
          fs.stat(path.join(this.wikiDir, pagePath)),
        ])

        if (!content) {
          return null
        }

        return {
          path: pagePath,
          title: extractPageTitle({ path: pagePath, content }),
          updatedAt: stat.mtimeMs,
        } satisfies WikiPageSummary
      }),
    )

    return summaries
      .filter((page): page is WikiPageSummary => page !== null)
      .sort((left, right) => right.updatedAt - left.updatedAt || left.title.localeCompare(right.title))
  }

  async appendLog(type: string, message: string): Promise<void> {
    const logPath = path.join(this.wikiDir, 'log.md')
    const entry = `- [${new Date().toISOString()}] [${type}] ${message}\n`
    try {
      await fs.appendFile(logPath, entry)
    } catch {
      await fs.writeFile(logPath, `# Wiki Log\n\n${entry}`)
    }
  }

  async appendStructuredLog(type: string, subject: string, details: string[]): Promise<void> {
    const logPath = path.join(this.wikiDir, 'log.md')
    const timestamp = new Date().toISOString()
    const body = details.map((detail) => `- ${detail}`).join('\n')
    const entry = `## [${timestamp}] ${type} | ${subject}\n${body}\n\n`

    try {
      await fs.appendFile(logPath, entry)
    } catch {
      await fs.writeFile(logPath, `# Wiki Log\n\n${entry}`)
    }
  }

  async readLog(): Promise<string> {
    return (await this.readPage('log.md')) ?? '# Wiki Log\n\n'
  }

  async readRecentLogEntries(limit: number): Promise<StructuredLogEntry[]> {
    const log = await this.readLog()
    const sections = log.split(/^## /m).slice(1)
    const entries = sections
      .map((section) => {
        const normalized = `## ${section}`.trim()
        const [header, ...detailLines] = normalized.split('\n')
        const match = header.match(/^## \[(.+?)\] ([^|]+) \| (.+)$/)
        if (!match) {
          return null
        }

        return {
          timestamp: match[1],
          type: match[2].trim(),
          subject: match[3].trim(),
          details: detailLines
            .map((line) => line.trim())
            .filter((line) => line.startsWith('- '))
            .map((line) => line.slice(2)),
        } satisfies StructuredLogEntry
      })
      .filter((entry): entry is StructuredLogEntry => entry !== null)

    return entries.slice(-limit)
  }

  async writeIndex(content: string): Promise<void> {
    await this.writePage('index.md', content)
  }

  async readIndex(): Promise<string | null> {
    return this.readPage('index.md')
  }

  async rewriteIndex(sections: IndexSection[]): Promise<void> {
    const lines = ['# Wiki Index', '']
    for (const section of sections) {
      lines.push(`## ${section.title}`)
      for (const entry of section.entries) {
        lines.push(`- [${entry.title}](${entry.path}) — ${entry.summary}`)
      }
      lines.push('')
    }
    await this.writeIndex(lines.join('\n').trimEnd() + '\n')
  }

  async syncIndexFromPages(): Promise<void> {
    await this.rewriteIndex(buildIndexSections(await this.readAllPages()))
  }

  private async collectMarkdownFiles(dirPath: string, basePath = ''): Promise<string[]> {
    const files = await this.collectFiles(dirPath, basePath)
    return files.filter((relativePath) => relativePath.endsWith('.md'))
  }

  private async collectFiles(dirPath: string, basePath = ''): Promise<string[]> {
    let entries: Dirent[]
    try {
      entries = (await fs.readdir(dirPath, { withFileTypes: true })) as Dirent[]
    } catch {
      return []
    }

    const files: string[] = []
    for (const entry of entries) {
      const relativePath = basePath ? `${basePath}/${entry.name}` : entry.name
      const fullPath = path.join(dirPath, entry.name)
      if (entry.isDirectory()) {
        files.push(...(await this.collectFiles(fullPath, relativePath)))
      } else if (entry.isFile()) {
        files.push(relativePath)
      }
    }

    return files
  }
}

export function buildIndexSections(pages: WikiPage[]): IndexSection[] {
  const groupedEntries = new Map<string, IndexSection['entries']>()

  for (const page of [...pages].sort((left, right) => left.path.localeCompare(right.path))) {
    const [directory] = page.path.split('/')
    const sectionTitle = SECTION_TITLES[directory] ?? toTitleCase(directory || 'pages')
    const entries = groupedEntries.get(sectionTitle) ?? []
    entries.push({
      title: extractPageTitle(page),
      path: page.path,
      summary: extractPageSummary(page),
    })
    groupedEntries.set(sectionTitle, entries)
  }

  return Array.from(groupedEntries.entries())
    .sort(([left], [right]) => sectionRank(left) - sectionRank(right) || left.localeCompare(right))
    .map(([title, entries]) => ({
      title,
      entries: entries.sort((left, right) => left.title.localeCompare(right.title)),
    }))
}

export function extractPageTitle(page: WikiPage): string {
  const match = page.content.match(/^#\s+(.+)$/m)
  if (match) {
    return match[1].trim()
  }

  const filename = page.path.split('/').pop() ?? page.path
  return filename.replace(/\.md$/, '')
}

function extractPageSummary(page: WikiPage): string {
  const lines = page.content
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

  const summaryLine = lines.find((line) => !line.startsWith('#'))
  if (!summaryLine) {
    return '待补充摘要'
  }

  return summaryLine.replace(/\[\[([^\]]+)\]\]/g, '$1')
}

function sectionRank(title: string): number {
  const order = ['Topics', 'Entities', 'Analyses', 'Comparisons']
  const rank = order.indexOf(title)
  return rank === -1 ? order.length : rank
}

function toTitleCase(value: string): string {
  return value
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1))
    .join(' ')
}
