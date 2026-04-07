import { Hono } from 'hono'
import { LintPipeline, type LintReport } from '../core/lint'
import type { WikiSearch } from '../core/search'
import type { WikiStore } from '../core/wiki-store'
import type { LLMProvider } from '../llm/types'
import { TaskQueue } from '../queue'

export function createLintRoutes(
  store: WikiStore,
  search: WikiSearch,
  getLLM: () => Promise<LLMProvider>,
  queue: TaskQueue,
  schema: string,
): Hono {
  const app = new Hono()
  let lastReport: LintReport | null = null

  app.post('/run', async (context) => {
    queue.enqueue('lint', async (emit, control) => {
      control.throwIfCancelled()
      emit('开始 Wiki 质检...')
      const pipeline = new LintPipeline(store, await getLLM(), schema)
      lastReport = await pipeline.run({
        signal: control.signal,
        emitProgress: (message) => emit(`[lint] ${message}`),
      })
      control.throwIfCancelled()
      emit(`质检完成，发现 ${lastReport.issues.length} 个问题`)
    })

    return context.json({ status: 'queued' })
  })

  app.post('/cancel', (context) => {
    const result = queue.cancel('lint')
    if (!result.cancelledRunning && result.removedPending === 0) {
      return context.json({ status: 'idle' })
    }

    return context.json({
      status: 'cancel-requested',
      running: result.cancelledRunning,
      removedPending: result.removedPending,
    })
  })

  app.get('/status', (context) => {
    return context.json(queue.getTaskStatus('lint'))
  })

  app.get('/report', async (context) => {
    if (!lastReport) {
      const persistedReport = await store.readArtifact('reports/lint/latest.json')
      if (persistedReport) {
        lastReport = JSON.parse(persistedReport) as LintReport
      }
    }

    return context.json({ report: lastReport })
  })

  app.post('/fix', async (context) => {
    const body = await context.req.json().catch(() => ({} as { issueIndex?: number }))
    const issueIndex = body.issueIndex ?? -1
    if (!lastReport || issueIndex < 0 || issueIndex >= lastReport.issues.length) {
      return context.json({ error: 'Invalid issue index' }, 400)
    }

    const pipeline = new LintPipeline(store, await getLLM(), schema)
    await pipeline.fixIssue(lastReport.issues[issueIndex])
    search.rebuild(await store.readAllPages())
    return context.json({ status: 'fixed' })
  })

  return app
}
