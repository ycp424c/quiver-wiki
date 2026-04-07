import fs from 'node:fs/promises'
import path from 'node:path'

export interface WikiPage {
  path: string
  content: string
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

  async listPages(): Promise<string[]> {
    const pages: string[] = []
    for (const subdir of ['topics', 'entities']) {
      const dir = path.join(this.wikiDir, subdir)
      let entries: string[]
      try {
        entries = await fs.readdir(dir)
      } catch {
        continue
      }

      for (const entry of entries) {
        if (entry.endsWith('.md')) {
          pages.push(`${subdir}/${entry}`)
        }
      }
    }

    return pages.sort()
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

  async appendLog(type: string, message: string): Promise<void> {
    const logPath = path.join(this.wikiDir, 'log.md')
    const entry = `- [${new Date().toISOString()}] [${type}] ${message}\n`
    try {
      await fs.appendFile(logPath, entry)
    } catch {
      await fs.writeFile(logPath, `# Wiki Log\n\n${entry}`)
    }
  }

  async writeIndex(content: string): Promise<void> {
    await this.writePage('index.md', content)
  }

  async readIndex(): Promise<string | null> {
    return this.readPage('index.md')
  }
}
