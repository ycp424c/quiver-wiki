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

  it('writes and reads structured log entries', async () => {
    const store = new WikiStore(WIKI_DIR)
    await store.appendStructuredLog('ingest', '健身记录 2024', [
      'source: NOTE-001',
      'pages: topics/fitness.md',
      'summary: 更新了年度健身总结',
    ])

    const recent = await store.readRecentLogEntries(1)
    expect(recent).toHaveLength(1)
    expect(recent[0].type).toBe('ingest')
    expect(recent[0].subject).toBe('健身记录 2024')
    expect(recent[0].details).toContain('source: NOTE-001')
  })

  it('rewrites index by sections', async () => {
    const store = new WikiStore(WIKI_DIR)
    await store.rewriteIndex([
      {
        title: 'Topics',
        entries: [{ title: '健身', path: 'topics/fitness.md', summary: '运动与训练' }],
      },
      {
        title: 'Analyses',
        entries: [{ title: '健身对比', path: 'analyses/fitness-comparison.md', summary: '年度变化对比' }],
      },
    ])

    const index = await store.readIndex()
    expect(index).toContain('## Topics')
    expect(index).toContain('- [健身](topics/fitness.md) — 运动与训练')
    expect(index).toContain('## Analyses')
    expect(index).toContain('- [健身对比](analyses/fitness-comparison.md) — 年度变化对比')
  })

  it('syncs index from current pages with derived sections', async () => {
    const store = new WikiStore(WIKI_DIR)
    await store.writePage('topics/fitness.md', '# 健身\n\n运动与训练。\n')
    await store.writePage('analyses/fitness-summary.md', '# 健身总结\n\n2024 年训练重点。\n')

    await store.syncIndexFromPages()

    const index = await store.readIndex()
    expect(index).toContain('## Topics')
    expect(index).toContain('- [健身](topics/fitness.md) — 运动与训练。')
    expect(index).toContain('## Analyses')
    expect(index).toContain('- [健身总结](analyses/fitness-summary.md) — 2024 年训练重点。')
  })
})
