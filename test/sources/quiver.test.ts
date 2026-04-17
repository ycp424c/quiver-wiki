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
  const dupNbDir = path.join(FIXTURE_DIR, 'NB-002.qvnotebook')
  const dupNoteDir = path.join(dupNbDir, 'NOTE-001.qvnote')
  const secondNoteDir = path.join(dupNbDir, 'NOTE-002.qvnote')
  await fs.rm(FIXTURE_DIR, { recursive: true, force: true })
  await fs.mkdir(noteDir, { recursive: true })
  await fs.mkdir(dupNoteDir, { recursive: true })
  await fs.mkdir(secondNoteDir, { recursive: true })

  await fs.writeFile(
    path.join(FIXTURE_DIR, 'meta.json'),
    JSON.stringify({
      children: [{ uuid: 'NB-001' }, { uuid: 'NB-002' }],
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
    path.join(dupNbDir, 'meta.json'),
    JSON.stringify({
      name: '重复笔记本',
      uuid: 'NB-002',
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

  await fs.writeFile(
    path.join(dupNoteDir, 'meta.json'),
    JSON.stringify({
      created_at: 1700000000,
      updated_at: 1700200000,
      tags: ['duplicate'],
      title: '测试笔记',
      uuid: 'NOTE-001',
    }),
  )

  await fs.writeFile(
    path.join(dupNoteDir, 'content.json'),
    JSON.stringify({
      title: '测试笔记',
      cells: [{ type: 'markdown', data: '# 标题\n\n这是更新后的重复内容。' }],
    }),
  )

  await fs.writeFile(
    path.join(secondNoteDir, 'meta.json'),
    JSON.stringify({
      created_at: 1700000001,
      updated_at: 1700300000,
      tags: ['unique'],
      title: '第二篇笔记',
      uuid: 'NOTE-002',
    }),
  )

  await fs.writeFile(
    path.join(secondNoteDir, 'content.json'),
    JSON.stringify({
      title: '第二篇笔记',
      cells: [{ type: 'markdown', data: '# 第二篇\n\n独立内容。' }],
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
  it('deduplicates duplicate uuids and keeps the latest version', async () => {
    const notes = await scanQuiverLibrary(FIXTURE_DIR)

    expect(notes).toHaveLength(2)

    const primary = notes.find((note) => note.uuid === 'NOTE-001')
    const secondary = notes.find((note) => note.uuid === 'NOTE-002')

    expect(primary).toMatchObject({
      uuid: 'NOTE-001',
      notebook: '重复笔记本',
      updatedAt: 1700200000,
    })
    expect(primary?.content).toContain('这是更新后的重复内容。')
    expect(secondary).toMatchObject({
      uuid: 'NOTE-002',
      notebook: '重复笔记本',
      updatedAt: 1700300000,
    })
  })
})
