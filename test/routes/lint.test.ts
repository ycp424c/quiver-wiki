import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import { WikiSearch } from '../../src/server/core/search'
import type { WikiStore } from '../../src/server/core/wiki-store'
import { TaskQueue } from '../../src/server/queue'
import { createLintRoutes } from '../../src/server/routes/lint'

function createStoreStub(): WikiStore {
  return {
    readAllPages: async () => [],
    readIndex: async () => '# Wiki Index\n\n',
    readRecentLogEntries: async () => [],
    appendStructuredLog: async () => {},
    readPage: async () => null,
    writePage: async () => {},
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
})
