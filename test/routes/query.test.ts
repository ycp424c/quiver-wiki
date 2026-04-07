import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'
import type { QueryResult } from '../../src/server/core/query'
import type { WikiSearch } from '../../src/server/core/search'
import type { WikiStore } from '../../src/server/core/wiki-store'
import { createQueryRoutes } from '../../src/server/routes/query'

function createStoreStub(): WikiStore {
  return {
    readIndex: async () => '# Wiki Index\n\n',
    readRecentLogEntries: async () => [],
    readPage: async () => '# 健身\n\n每周跑步三次。\n',
    writePage: async () => {},
    readAllPages: async () => [],
    appendStructuredLog: async () => {},
    syncIndexFromPages: async () => {},
  } as WikiStore
}

describe('createQueryRoutes', () => {
  it('returns structured query results', async () => {
    const app = new Hono()
    const store = createStoreStub()
    const search = {
      query() {
        return [{ path: 'topics/fitness.md', score: 1 }]
      },
      rebuild() {},
    } as WikiSearch

    app.route(
      '/api/query',
      createQueryRoutes(
        store,
        search,
        async () =>
          ({
            async chat() {
              return JSON.stringify({
                answer: '基于 [topics/fitness.md] 的回答。',
                citations: [{ pages: ['topics/fitness.md'], claim: '健身重点' }],
                writebacks: [],
              })
            },
          }),
        'schema',
      ),
    )

    const response = await app.request('/api/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '总结健身重点' }),
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject<QueryResult>({
      answer: '基于 [topics/fitness.md] 的回答。',
      citations: [{ pages: ['topics/fitness.md'], claim: '健身重点' }],
    })
  })

  it('returns provider errors as json responses', async () => {
    const app = new Hono()
    const store = createStoreStub()
    const search = {
      query() {
        return [{ path: 'topics/fitness.md', score: 1 }]
      },
      rebuild() {},
    } as WikiSearch

    app.route(
      '/api/query',
      createQueryRoutes(
        store,
        search,
        async () => ({
          async chat() {
            throw new Error('Missing API key')
          },
        }),
        'schema',
      ),
    )

    const response = await app.request('/api/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '测试错误处理' }),
    })

    expect(response.status).toBe(502)
    await expect(response.json()).resolves.toEqual({
      error: 'Error: Missing API key',
    })
  })
})
