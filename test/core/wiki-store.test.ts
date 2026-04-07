import fs from 'node:fs/promises'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { WikiStore } from '../../src/server/core/wiki-store'
import { dirnameFromMetaUrl } from '../helpers/path'

const __dirname = dirnameFromMetaUrl(import.meta.url)
const WIKI_DIR = path.join(__dirname, '../fixtures/test-wiki')

beforeEach(async () => {
  await fs.rm(WIKI_DIR, { recursive: true, force: true })
  await fs.mkdir(path.join(WIKI_DIR, 'topics'), { recursive: true })
  await fs.mkdir(path.join(WIKI_DIR, 'entities'), { recursive: true })
})

describe('WikiStore', () => {
  it('reads and writes a wiki page', async () => {
    const store = new WikiStore(WIKI_DIR)
    await store.writePage('topics/fitness.md', '# 健身\n\n每周锻炼三次。')

    const content = await store.readPage('topics/fitness.md')
    expect(content).toBe('# 健身\n\n每周锻炼三次。')
  })

  it('lists all pages', async () => {
    const store = new WikiStore(WIKI_DIR)
    await store.writePage('topics/fitness.md', '# 健身')
    await store.writePage('entities/react.md', '# React')

    const pages = await store.listPages()
    expect(pages).toContain('topics/fitness.md')
    expect(pages).toContain('entities/react.md')
  })

  it('returns null for non-existent page', async () => {
    const store = new WikiStore(WIKI_DIR)
    const content = await store.readPage('topics/nonexistent.md')
    expect(content).toBeNull()
  })

  it('appends to log', async () => {
    const store = new WikiStore(WIKI_DIR)
    await store.appendLog('ingest', '摄入了 3 篇笔记 | 影响页面: fitness, react')
    await store.appendLog('query', '查询: 我的健身记录')

    const log = await store.readPage('log.md')
    expect(log).toContain('[ingest]')
    expect(log).toContain('[query]')
    expect(log).toContain('摄入了 3 篇笔记')
  })
})
