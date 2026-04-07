import fs from 'node:fs/promises'
import path from 'node:path'
import type { QuiverNote } from './sources/quiver'

export interface IngestedEntry {
  updatedAt: number
  contentHash: string
  ingestedAt: string
}

interface SourcesStateData {
  quiver: Record<string, IngestedEntry>
  external: Record<string, IngestedEntry>
}

export interface SourcesDiff {
  added: QuiverNote[]
  modified: QuiverNote[]
  unchanged: QuiverNote[]
}

export class SourcesState {
  private constructor(
    private readonly data: SourcesStateData,
    private readonly filePath: string | null,
  ) {}

  static empty(): SourcesState {
    return new SourcesState({ quiver: {}, external: {} }, null)
  }

  static async load(filePath: string): Promise<SourcesState> {
    try {
      const raw = await fs.readFile(filePath, 'utf8')
      const parsed = JSON.parse(raw) as SourcesStateData
      return new SourcesState(
        {
          quiver: parsed.quiver ?? {},
          external: parsed.external ?? {},
        },
        filePath,
      )
    } catch {
      return new SourcesState({ quiver: {}, external: {} }, filePath)
    }
  }

  getQuiver(uuid: string): IngestedEntry | undefined {
    return this.data.quiver[uuid]
  }

  getExternal(key: string): IngestedEntry | undefined {
    return this.data.external[key]
  }

  markIngested(
    type: 'quiver' | 'external',
    key: string,
    entry: Omit<IngestedEntry, 'ingestedAt'>,
  ): void {
    this.data[type][key] = {
      ...entry,
      ingestedAt: new Date().toISOString(),
    }
  }

  async save(): Promise<void> {
    if (!this.filePath) {
      throw new Error('No file path set')
    }

    await fs.mkdir(path.dirname(this.filePath), { recursive: true })
    await fs.writeFile(this.filePath, JSON.stringify(this.data, null, 2))
  }
}

export function diffSources(notes: QuiverNote[], state: SourcesState): SourcesDiff {
  const added: QuiverNote[] = []
  const modified: QuiverNote[] = []
  const unchanged: QuiverNote[] = []

  for (const note of notes) {
    const existing = state.getQuiver(note.uuid)
    if (!existing) {
      added.push(note)
      continue
    }

    if (existing.updatedAt !== note.updatedAt) {
      modified.push(note)
      continue
    }

    unchanged.push(note)
  }

  return { added, modified, unchanged }
}
