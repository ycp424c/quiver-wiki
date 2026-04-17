import type { Dirent } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'

export interface QuiverNote {
  uuid: string
  title: string
  notebook: string
  tags: string[]
  createdAt: number
  updatedAt: number
  content: string
}

interface LibraryNode {
  uuid: string
  children?: LibraryNode[]
}

interface LibraryMeta {
  children?: LibraryNode[]
}

interface NotebookMeta {
  name: string
}

interface NoteMeta {
  created_at: number
  updated_at: number
  tags?: string[]
  title: string
  uuid: string
}

interface NoteCell {
  type: string
  data?: string
}

interface NoteContent {
  cells?: NoteCell[]
}

export async function parseQuiverNote(noteDir: string, notebook: string): Promise<QuiverNote> {
  const [metaRaw, contentRaw] = await Promise.all([
    fs.readFile(path.join(noteDir, 'meta.json'), 'utf8'),
    fs.readFile(path.join(noteDir, 'content.json'), 'utf8'),
  ])

  const meta = JSON.parse(metaRaw) as NoteMeta
  const content = JSON.parse(contentRaw) as NoteContent

  const fullContent = (content.cells ?? [])
    .filter((cell) => cell.type === 'markdown' && typeof cell.data === 'string')
    .map((cell) => cell.data?.trim())
    .filter(Boolean)
    .join('\n\n')

  return {
    uuid: meta.uuid,
    title: meta.title,
    notebook,
    tags: meta.tags ?? [],
    createdAt: meta.created_at,
    updatedAt: meta.updated_at,
    content: fullContent,
  }
}

function collectNotebookUuids(nodes: LibraryNode[] = []): string[] {
  const uuids: string[] = []
  for (const node of nodes) {
    uuids.push(node.uuid)
    if (node.children?.length) {
      uuids.push(...collectNotebookUuids(node.children))
    }
  }
  return uuids
}

export async function scanQuiverLibrary(libraryPath: string): Promise<QuiverNote[]> {
  const raw = await fs.readFile(path.join(libraryPath, 'meta.json'), 'utf8')
  const meta = JSON.parse(raw) as LibraryMeta
  const notebookUuids = collectNotebookUuids(meta.children)
  const notesByUuid = new Map<string, QuiverNote>()

  for (const uuid of notebookUuids) {
    const notebookDir = path.join(libraryPath, `${uuid}.qvnotebook`)
    let notebookMeta: NotebookMeta
    try {
      notebookMeta = JSON.parse(await fs.readFile(path.join(notebookDir, 'meta.json'), 'utf8')) as NotebookMeta
    } catch {
      continue
    }

    let entries: Dirent[]
    try {
      entries = await fs.readdir(notebookDir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.endsWith('.qvnote')) {
        continue
      }

      try {
        const note = await parseQuiverNote(path.join(notebookDir, entry.name), notebookMeta.name)
        const existing = notesByUuid.get(note.uuid)
        if (!existing || note.updatedAt > existing.updatedAt) {
          notesByUuid.set(note.uuid, note)
        }
      } catch {
        // Skip malformed notes to keep scans resilient.
      }
    }
  }

  return [...notesByUuid.values()]
}
