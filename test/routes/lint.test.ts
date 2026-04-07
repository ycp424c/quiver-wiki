import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { WikiSearch } from '../../src/server/core/search'
import type { WikiStore } from '../../src/server/core/wiki-store'
import { WikiStore as RealWikiStore } from '../../src/server/core/wiki-store'
import { TaskQueue } from '../../src/server/queue'
import { createLintRoutes } from '../../src/server/routes/lint'

function createStoreStub(): WikiStore {
  return {
    readAllPages: async () => [],
    readIndex: async () => '# Wiki Index\n\n',
    readRecentLogEntries: async () => [],
    appendStructuredLog: async () => {},
    readPage: async () => null,
    readArtifact: async () => null,
    writePage: async () => {},
    writeArtifact: async () => {},
    syncIndexFromPages: async () => {},
  } as WikiStore
}

describe('createLintRoutes', () => {
  it('runs lint and exposes the last report', async () => {
    const queue = new TaskQueue()
    const app = new Hono()
    app.route(
      '/api/lint',
      createLintRoutes(
        createStoreStub(),
        new WikiSearch(),
        async () => ({
          async chat() {
            return JSON.stringify({ reviewTargets: [] })
          },
        }),
        queue,
        'schema',
      ),
    )

    const runResponse = await app.request('/api/lint/run', { method: 'POST' })
    expect(runResponse.status).toBe(200)
    await queue.waitForAll()

    const reportResponse = await app.request('/api/lint/report')
    expect(reportResponse.status).toBe(200)
    await expect(reportResponse.json()).resolves.toMatchObject({
      report: {
        issues: [],
        scannedPages: 0,
      },
    })
  })

  it('rejects invalid fix indexes', async () => {
    const queue = new TaskQueue()
    const app = new Hono()
    app.route(
      '/api/lint',
      createLintRoutes(
        createStoreStub(),
        new WikiSearch(),
        async () => ({
          async chat() {
            return JSON.stringify({ reviewTargets: [] })
          },
        }),
        queue,
        'schema',
      ),
    )

    await app.request('/api/lint/run', { method: 'POST' })
    await queue.waitForAll()
    const response = await app.request('/api/lint/fix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issueIndex: 3 }),
    })

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toEqual({
      error: 'Invalid issue index',
    })
  })

  it('loads the latest persisted report after a fresh route instance starts', async () => {
    const wikiDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quiver-lint-route-'))
    await fs.mkdir(path.join(wikiDir, 'topics'), { recursive: true })
    await fs.writeFile(path.join(wikiDir, 'topics/fitness.md'), '# 健身\n\n引用 [[running]]。\n')
    await fs.writeFile(path.join(wikiDir, 'index.md'), '# Wiki Index\n\n## Topics\n- [健身](topics/fitness.md) — 运动\n')
    await fs.writeFile(path.join(wikiDir, 'log.md'), '# Wiki Log\n\n')

    const store = new RealWikiStore(wikiDir)
    const llm = async () => ({
      async chat() {
        return JSON.stringify({ reviewTargets: [] })
      },
    })

    const firstQueue = new TaskQueue()
    const firstApp = new Hono()
    firstApp.route('/api/lint', createLintRoutes(store, new WikiSearch(), llm, firstQueue, 'schema'))

    await firstApp.request('/api/lint/run', { method: 'POST' })
    await firstQueue.waitForAll()

    const secondApp = new Hono()
    secondApp.route('/api/lint', createLintRoutes(store, new WikiSearch(), llm, new TaskQueue(), 'schema'))

    const reportResponse = await secondApp.request('/api/lint/report')
    expect(reportResponse.status).toBe(200)
    await expect(reportResponse.json()).resolves.toMatchObject({
      report: {
        savedReportPath: expect.stringMatching(/^reports\/lint\/.+\.json$/),
        scannedPages: 1,
      },
    })
  })
})
