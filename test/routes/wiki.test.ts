import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Hono } from 'hono'
import { afterEach, describe, expect, it } from 'vitest'
import { WikiSearch } from '../../src/server/core/search'
import { WikiStore } from '../../src/server/core/wiki-store'
import { createWikiRoutes } from '../../src/server/routes/wiki'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })))
})

async function createWikiApp() {
  const wikiDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quiver-wiki-route-'))
  tempDirs.push(wikiDir)
  await fs.mkdir(path.join(wikiDir, 'topics'), { recursive: true })
  await fs.mkdir(path.join(wikiDir, 'entities'), { recursive: true })
  await fs.writeFile(path.join(wikiDir, 'topics/fitness.md'), '# 健身总结\n\n每周锻炼三次。\n')
  await fs.writeFile(path.join(wikiDir, 'topics/running.md'), '# 跑步记录\n\n间歇训练。\n')
  await fs.writeFile(path.join(wikiDir, 'entities/react.md'), '# React\n\n前端框架。\n')
  await fs.writeFile(path.join(wikiDir, 'index.md'), '# Wiki Index\n\n')
  await fs.utimes(path.join(wikiDir, 'topics/fitness.md'), new Date(1700100000000), new Date(1700100000000))
  await fs.utimes(path.join(wikiDir, 'topics/running.md'), new Date(1700200000000), new Date(1700200000000))
  await fs.utimes(path.join(wikiDir, 'entities/react.md'), new Date(1700150000000), new Date(1700150000000))

  const store = new WikiStore(wikiDir)
  const search = new WikiSearch()
  search.rebuild(await store.readAllPages())

  const app = new Hono()
  app.route('/api/wiki', createWikiRoutes(store, search))
  return app
}

describe('createWikiRoutes', () => {
  it('returns page titles for the sidebar list', async () => {
    const app = await createWikiApp()

    const response = await app.request('/api/wiki/pages')
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      pages: [
        {
          path: 'topics/running.md',
          title: '跑步记录',
          updatedAt: 1700200000000,
        },
        {
          path: 'entities/react.md',
          title: 'React',
          updatedAt: 1700150000000,
        },
        {
          path: 'topics/fitness.md',
          title: '健身总结',
          updatedAt: 1700100000000,
        },
      ],
    })
  })

  it('returns page title together with page content', async () => {
    const app = await createWikiApp()

    const response = await app.request('/api/wiki/pages/topics/fitness.md')
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      path: 'topics/fitness.md',
      title: '健身总结',
      content: '# 健身总结\n\n每周锻炼三次。\n',
    })
  })
})
