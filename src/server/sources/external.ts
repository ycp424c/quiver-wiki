import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

export interface ExternalDoc {
  key: string
  title: string
  content: string
  contentHash: string
}

export async function scanExternalDir(dirPath: string): Promise<ExternalDoc[]> {
  let entries: string[]
  try {
    entries = await fs.readdir(dirPath)
  } catch {
    return []
  }

  const docs: ExternalDoc[] = []
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry)
    const stat = await fs.stat(fullPath)
    if (!stat.isFile()) {
      continue
    }

    const ext = path.extname(entry).toLowerCase()
    if (!['.md', '.markdown', '.txt'].includes(ext)) {
      continue
    }

    const content = await fs.readFile(fullPath, 'utf8')
    docs.push({
      key: entry,
      title: path.basename(entry, ext),
      content,
      contentHash: createHash('sha256').update(content).digest('hex'),
    })
  }

  return docs
}
