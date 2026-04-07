import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { dirnameFromMetaUrl } from '../helpers/path'
import { parseQuiverNote, scanQuiverLibrary } from '../../src/server/sources/quiver'

const __dirname = dirnameFromMetaUrl(import.meta.url)
const FIXTURE_DIR = path.join(__dirname, '../fixtures/quiver')

beforeAll(async () => {
  const nbDir = path.join(FIXTURE_DIR, 'NB-001.qvnotebook')
  const noteDir = path.join(nbDir, 'NOTE-001.qvnote')
  await fs.rm(FIXTURE_DIR, { recursive: true, force: true })
  await fs.mkdir(noteDir, { recursive: true })

  await fs.writeFile(
    path.join(FIXTURE_DIR, 'meta.json'),
    JSON.stringify({
      children: [{ uuid: 'NB-001' }],
      uuid: 'Notebooks',
    }),
  )

  await fs.writeFile(
    path.join(nbDir, 'meta.json'),
    JSON.stringify({
      name: '测试笔记本',
      uuid: 'NB-001',
    }),
  )

  await fs.writeFile(
    path.join(noteDir, 'meta.json'),
    JSON.stringify({
      created_at: 1700000000,
      updated_at: 1700100000,
      tags: ['test', 'sample'],
      title: '测试笔记',
      uuid: 'NOTE-001',
    }),
  )

  await fs.writeFile(
    path.join(noteDir, 'content.json'),
    JSON.stringify({
      title: '测试笔记',
      cells: [
        { type: 'markdown', data: '# 标题\n\n这是一段测试内容。' },
        { type: 'markdown', data: '## 第二节\n\n更多内容。' },
      ],
    }),
  )
})

describe('parseQuiverNote', () => {
  it('parses a single note directory into QuiverNote', async () => {
    const noteDir = path.join(FIXTURE_DIR, 'NB-001.qvnotebook', 'NOTE-001.qvnote')
    const note = await parseQuiverNote(noteDir, '测试笔记本')

    expect(note.uuid).toBe('NOTE-001')
    expect(note.title).toBe('测试笔记')
    expect(note.notebook).toBe('测试笔记本')
    expect(note.tags).toEqual(['test', 'sample'])
    expect(note.createdAt).toBe(1700000000)
    expect(note.updatedAt).toBe(1700100000)
    expect(note.content).toContain('# 标题')
    expect(note.content).toContain('## 第二节')
  })
})

describe('scanQuiverLibrary', () => {
  it('returns all notes from the library', async () => {
    const notes = await scanQuiverLibrary(FIXTURE_DIR)

    expect(notes).toHaveLength(1)
    expect(notes[0].uuid).toBe('NOTE-001')
    expect(notes[0].notebook).toBe('测试笔记本')
  })
})
