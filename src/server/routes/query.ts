import { Hono } from 'hono'
import { QueryPipeline } from '../core/query'
import type { WikiSearch } from '../core/search'
import type { WikiStore } from '../core/wiki-store'
import type { LLMProvider } from '../llm/types'

export function createQueryRoutes(
  store: WikiStore,
  search: WikiSearch,
  getLLM: () => Promise<LLMProvider>,
  schema: string,
): Hono {
  const app = new Hono()

  app.post('/', async (context) => {
    const body = await context.req.json().catch(() => ({} as { question?: string }))
    const question = body.question?.trim()
    if (!question) {
      return context.json({ error: 'question is required' }, 400)
    }

    try {
      const pipeline = new QueryPipeline(store, search, await getLLM(), schema)
      return context.json(await pipeline.query(question))
    } catch (error) {
      return context.json({ error: String(error) }, 502)
    }
  })

  return app
}
