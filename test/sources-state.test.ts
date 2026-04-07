import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import type { QuiverNote } from '../src/server/sources/quiver'
import { SourcesState, diffSources } from '../src/server/sources-state'
import { dirnameFromMetaUrl } from './helpers/path'

const __dirname = dirnameFromMetaUrl(import.meta.url)
const STATE_PATH = path.join(__dirname, 'fixtures/test-sources-state.json')

beforeEach(async () => {
  await fs.mkdir(path.dirname(STATE_PATH), { recursive: true })
  try {
    await fs.unlink(STATE_PATH)
  } catch {}
})

function makeNote(overrides: Partial<QuiverNote> = {}): QuiverNote {
  return {
    uuid: 'note-1',
    title: '测试',
    notebook: '笔记本',
    tags: [],
    createdAt: 1700000000,
    updatedAt: 1700100000,
    content: '内容',
    ...overrides,
  }
}

describe('SourcesState', () => {
  it('starts empty when file does not exist', async () => {
    const state = await SourcesState.load(STATE_PATH)
    expect(state.getQuiver('nonexistent')).toBeUndefined()
  })

  it('saves and loads state', async () => {
    const state = await SourcesState.load(STATE_PATH)
    state.markIngested('quiver', 'note-1', { updatedAt: 1700100000, contentHash: 'abc123' })
    await state.save()

    const reloaded = await SourcesState.load(STATE_PATH)
    expect(reloaded.getQuiver('note-1')).toEqual({
      updatedAt: 1700100000,
      contentHash: 'abc123',
      ingestedAt: expect.any(String),
    })
  })
})

describe('diffSources', () => {
  it('detects new notes', () => {
    const notes = [makeNote({ uuid: 'new-1' })]
    const state = SourcesState.empty()
    const diff = diffSources(notes, state)

    expect(diff.added).toHaveLength(1)
    expect(diff.modified).toHaveLength(0)
    expect(diff.unchanged).toHaveLength(0)
  })

  it('detects modified notes by updatedAt', () => {
    const state = SourcesState.empty()
    state.markIngested('quiver', 'note-1', { updatedAt: 1700000000, contentHash: 'old' })

    const notes = [makeNote({ uuid: 'note-1', updatedAt: 1700200000 })]
    const diff = diffSources(notes, state)

    expect(diff.added).toHaveLength(0)
    expect(diff.modified).toHaveLength(1)
  })

  it('skips unchanged notes', () => {
    const state = SourcesState.empty()
    state.markIngested('quiver', 'note-1', { updatedAt: 1700100000, contentHash: 'hash' })

    const notes = [makeNote({ uuid: 'note-1', updatedAt: 1700100000 })]
    const diff = diffSources(notes, state)

    expect(diff.unchanged).toHaveLength(1)
    expect(diff.added).toHaveLength(0)
    expect(diff.modified).toHaveLength(0)
  })
})
