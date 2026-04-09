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

  it('lists historical reports and allows reading a specific report by path', async () => {
    const wikiDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quiver-lint-history-'))
    await fs.mkdir(path.join(wikiDir, 'reports/lint'), { recursive: true })
    await fs.writeFile(
      path.join(wikiDir, 'reports/lint/2026-04-08T10-00-00.000Z.json'),
      JSON.stringify({
        issues: [{ type: 'missing-link', description: 'A', pages: ['topics/a.md'] }],
        scannedPages: 1,
        timestamp: '2026-04-08T10:00:00.000Z',
        savedReportPath: 'reports/lint/2026-04-08T10-00-00.000Z.json',
      }),
    )
    await fs.writeFile(
      path.join(wikiDir, 'reports/lint/2026-04-08T11-00-00.000Z.json'),
      JSON.stringify({
        issues: [{ type: 'link-format', description: 'B', pages: ['topics/b.md'] }],
        scannedPages: 2,
        timestamp: '2026-04-08T11:00:00.000Z',
        savedReportPath: 'reports/lint/2026-04-08T11-00-00.000Z.json',
      }),
    )
    await fs.writeFile(
      path.join(wikiDir, 'reports/lint/latest.json'),
      JSON.stringify({
        issues: [{ type: 'link-format', description: 'B', pages: ['topics/b.md'] }],
        scannedPages: 2,
        timestamp: '2026-04-08T11:00:00.000Z',
        savedReportPath: 'reports/lint/2026-04-08T11-00-00.000Z.json',
      }),
    )

    const store = new RealWikiStore(wikiDir)
    const app = new Hono()
    app.route(
      '/api/lint',
      createLintRoutes(
        store,
        new WikiSearch(),
        async () => ({
          async chat() {
            return JSON.stringify({ reviewTargets: [] })
          },
        }),
        new TaskQueue(),
        'schema',
      ),
    )

    const listResponse = await app.request('/api/lint/reports')
    expect(listResponse.status).toBe(200)
    await expect(listResponse.json()).resolves.toMatchObject({
      reports: [
        expect.objectContaining({
          savedReportPath: 'reports/lint/2026-04-08T11-00-00.000Z.json',
          issueCount: 1,
        }),
        expect.objectContaining({
          savedReportPath: 'reports/lint/2026-04-08T10-00-00.000Z.json',
          issueCount: 1,
        }),
      ],
    })

    const reportResponse = await app.request('/api/lint/report?path=reports/lint/2026-04-08T10-00-00.000Z.json')
    expect(reportResponse.status).toBe(200)
    await expect(reportResponse.json()).resolves.toMatchObject({
      report: {
        savedReportPath: 'reports/lint/2026-04-08T10-00-00.000Z.json',
        scannedPages: 1,
      },
    })
  })

  it('tracks per-issue status for fix-all runs', async () => {
    const wikiDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quiver-lint-fix-all-'))
    await fs.mkdir(path.join(wikiDir, 'topics'), { recursive: true })
    await fs.writeFile(path.join(wikiDir, 'topics/fitness.md'), '# 健身\n\n引用 [[running]]。\n')
    await fs.writeFile(path.join(wikiDir, 'topics/old-plan.md'), '# 旧计划\n\n每周跑一次。\n')
    await fs.writeFile(
      path.join(wikiDir, 'index.md'),
      '# Wiki Index\n\n## Topics\n- [健身](topics/fitness.md) — 运动与训练\n- [旧计划](topics/old-plan.md) — 历史计划\n',
    )
    await fs.writeFile(
      path.join(wikiDir, 'log.md'),
      '# Wiki Log\n\n## [2026-04-07T12:00:00.000Z] ingest | 健身记录 2024\n- pages: topics/fitness.md, topics/old-plan.md\n',
    )

    const queue = new TaskQueue()
    const app = new Hono()
    const responses: Array<string | Error> = [
      JSON.stringify({
        reviewTargets: [
          {
            pages: ['topics/fitness.md', 'topics/old-plan.md'],
            reason: '需要深查',
          },
        ],
      }),
      JSON.stringify([
        {
          type: 'contradiction',
          description: '问题一',
          pages: ['topics/fitness.md'],
          suggestedFix: '修复问题一',
        },
        {
          type: 'stale',
          description: '问题二',
          pages: ['topics/old-plan.md'],
          suggestedFix: '修复问题二',
        },
      ]),
      '# fixed',
      new Error('fix failed'),
    ]
    app.route(
      '/api/lint',
      createLintRoutes(
        new RealWikiStore(wikiDir),
        new WikiSearch(),
        async () => ({
          async chat(messages) {
            const response = responses.shift()
            if (!response) {
              throw new Error('No mock response left')
            }
            if (response instanceof Error) {
              throw response
            }
            return response
          },
        }),
        queue,
        'schema',
      ),
    )

    await app.request('/api/lint/run', { method: 'POST' })
    await queue.waitForAll()

    const reportResponse = await app.request('/api/lint/report')
    const reportPayload = (await reportResponse.json()) as {
      report: {
        savedReportPath?: string
        issues: Array<{
          description: string
          pages: string[]
          suggestedFix?: string
        }>
      }
    }
    const reportPath = reportPayload.report.savedReportPath ?? ''

    const fixAllResponse = await app.request('/api/lint/fix-all', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reportPath }),
    })
    expect(fixAllResponse.status).toBe(200)

    const statusResponse = await app.request(`/api/lint/fix-status?path=${encodeURIComponent(reportPath)}`)
    expect(statusResponse.status).toBe(200)
    await expect(statusResponse.json()).resolves.toMatchObject({
      path: reportPath,
      items: expect.arrayContaining([
        expect.objectContaining({ status: 'fixed' }),
        expect.objectContaining({ status: 'failed', error: 'Error: fix failed' }),
      ]),
    })
  })

  it('fixes a selected historical report item by report path', async () => {
    const wikiDir = await fs.mkdtemp(path.join(os.tmpdir(), 'quiver-lint-fix-one-'))
    await fs.mkdir(path.join(wikiDir, 'topics'), { recursive: true })
    await fs.writeFile(path.join(wikiDir, 'topics/fitness.md'), '# 健身\n\n当前内容。\n')
    await fs.writeFile(
      path.join(wikiDir, 'index.md'),
      '# Wiki Index\n\n## Topics\n- [健身](topics/fitness.md) — 运动与训练\n',
    )
    await fs.writeFile(
      path.join(wikiDir, 'log.md'),
      '# Wiki Log\n\n## [2026-04-07T12:00:00.000Z] ingest | 健身记录 2024\n- pages: topics/fitness.md\n',
    )

    const queue = new TaskQueue()
    const app = new Hono()
    const responses = [
      JSON.stringify({
        reviewTargets: [
          {
            pages: ['topics/fitness.md'],
            reason: '需要深查',
          },
        ],
      }),
      JSON.stringify([
        {
          type: 'contradiction',
          description: '需要修复',
          pages: ['topics/fitness.md'],
          suggestedFix: '补上说明',
        },
      ]),
      '# fixed',
    ]
    app.route(
      '/api/lint',
      createLintRoutes(
        new RealWikiStore(wikiDir),
        new WikiSearch(),
        async () => ({
          async chat() {
            const response = responses.shift()
            if (!response) {
              throw new Error('No mock response left')
            }
            return response
          },
        }),
        queue,
        'schema',
      ),
    )

    await app.request('/api/lint/run', { method: 'POST' })
    await queue.waitForAll()

    const reportResponse = await app.request('/api/lint/report')
    const reportPayload = (await reportResponse.json()) as {
      report: {
        savedReportPath?: string
      }
    }
    const reportPath = reportPayload.report.savedReportPath ?? ''

    const fixResponse = await app.request('/api/lint/fix', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ issueIndex: 0, reportPath }),
    })
    expect(fixResponse.status).toBe(200)

    const statusResponse = await app.request(`/api/lint/fix-status?path=${encodeURIComponent(reportPath)}`)
    expect(statusResponse.status).toBe(200)
    await expect(statusResponse.json()).resolves.toMatchObject({
      path: reportPath,
      items: [expect.objectContaining({ issueIndex: 0, status: 'fixed' })],
    })
  })

  it('supports cancelling a running lint task', async () => {
    const queue = new TaskQueue()
    const app = new Hono()
    app.route(
      '/api/lint',
      createLintRoutes(
        createStoreStub(),
        new WikiSearch(),
        async () => ({
          async chat(_messages, options) {
            await new Promise<void>((resolve, reject) => {
              const timer = setTimeout(resolve, 120)
              options?.signal?.addEventListener(
                'abort',
                () => {
                  clearTimeout(timer)
                  reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
                },
                { once: true },
              )
            })
            return JSON.stringify({ reviewTargets: [] })
          },
        }),
        queue,
        'schema',
      ),
    )

    const runResponse = await app.request('/api/lint/run', { method: 'POST' })
    expect(runResponse.status).toBe(200)

    await new Promise((resolve) => setTimeout(resolve, 20))
    const cancelResponse = await app.request('/api/lint/cancel', { method: 'POST' })
    expect(cancelResponse.status).toBe(200)
    await expect(cancelResponse.json()).resolves.toMatchObject({
      status: 'cancel-requested',
    })

    await queue.waitForAll()
    const statusResponse = await app.request('/api/lint/status')
    await expect(statusResponse.json()).resolves.toEqual({ running: false, pending: 0 })
  })
})
