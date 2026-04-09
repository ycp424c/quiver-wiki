import { Hono } from 'hono'
import { LintPipeline, type LintReport } from '../core/lint'
import type { WikiSearch } from '../core/search'
import type { WikiStore } from '../core/wiki-store'
import type { LLMProvider } from '../llm/types'
import { TaskQueue } from '../queue'

interface FixStatusItem {
  issueIndex: number
  status: 'idle' | 'queued' | 'fixing' | 'fixed' | 'failed' | 'skipped'
  error?: string
}

interface FixStatusState {
  path: string
  items: FixStatusItem[]
}

interface ReportSummary {
  savedReportPath: string
  timestamp: string
  scannedPages: number
  issueCount: number
}

export function createLintRoutes(
  store: WikiStore,
  search: WikiSearch,
  getLLM: () => Promise<LLMProvider>,
  queue: TaskQueue,
  schema: string,
): Hono {
  const app = new Hono()
  let lastReport: LintReport | null = null
  const fixStatusByReportPath = new Map<string, FixStatusState>()

  function ensureFixState(report: LintReport): FixStatusState | null {
    if (!report.savedReportPath) {
      return null
    }

    const existing = fixStatusByReportPath.get(report.savedReportPath)
    if (existing) {
      return existing
    }

    const initialState: FixStatusState = {
      path: report.savedReportPath,
      items: report.issues.map((issue, issueIndex) => ({
        issueIndex,
        status: issue.suggestedFix ? 'idle' : 'skipped',
      })),
    }
    fixStatusByReportPath.set(report.savedReportPath, initialState)
    return initialState
  }

  async function loadReportByPath(reportPath: string): Promise<LintReport | null> {
    if (lastReport?.savedReportPath === reportPath) {
      return lastReport
    }
    const raw = await store.readArtifact(reportPath)
    return raw ? (JSON.parse(raw) as LintReport) : null
  }

  async function loadLatestReport(): Promise<LintReport | null> {
    if (lastReport) {
      return lastReport
    }
    const persistedReport = await store.readArtifact('reports/lint/latest.json')
    if (persistedReport) {
      lastReport = JSON.parse(persistedReport) as LintReport
    }
    return lastReport
  }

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
    const requestedPath = context.req.query('path')
    if (requestedPath) {
      const report = await loadReportByPath(requestedPath)
      return context.json({ report })
    }

    return context.json({ report: await loadLatestReport() })
  })

  app.get('/reports', async (context) => {
    const artifactPaths = await store.listArtifacts('reports/lint')
    const reportPaths = artifactPaths.filter((artifactPath) => artifactPath.endsWith('.json') && !artifactPath.endsWith('latest.json'))
    const summaries = (
      await Promise.all(
        reportPaths.map(async (reportPath) => {
          const report = await loadReportByPath(reportPath)
          if (!report?.savedReportPath) {
            return null
          }
          return {
            savedReportPath: report.savedReportPath,
            timestamp: report.timestamp,
            scannedPages: report.scannedPages,
            issueCount: report.issues.length,
          } satisfies ReportSummary
        }),
      )
    )
      .filter((summary): summary is ReportSummary => summary !== null)
      .sort((left, right) => right.timestamp.localeCompare(left.timestamp))

    return context.json({ reports: summaries })
  })

  app.post('/fix', async (context) => {
    const body = await context.req.json().catch(() => ({} as { issueIndex?: number; reportPath?: string }))
    const issueIndex = body.issueIndex ?? -1
    const reportPath = body.reportPath?.trim()
    const report = reportPath ? await loadReportByPath(reportPath) : await loadLatestReport()
    if (!report || issueIndex < 0 || issueIndex >= report.issues.length) {
      return context.json({ error: 'Invalid issue index' }, 400)
    }

    const pipeline = new LintPipeline(store, await getLLM(), schema)
    const state = ensureFixState(report)
    const stateItem = state?.items[issueIndex]
    if (stateItem) {
      stateItem.status = 'fixing'
      delete stateItem.error
    }

    try {
      await pipeline.fixIssue(report.issues[issueIndex])
      if (stateItem) {
        stateItem.status = 'fixed'
      }
    } catch (error) {
      if (stateItem) {
        stateItem.status = 'failed'
        stateItem.error = String(error)
      }
      throw error
    }

    search.rebuild(await store.readAllPages())
    return context.json({ status: 'fixed' })
  })

  app.post('/fix-all', async (context) => {
    const body = await context.req.json().catch(() => ({} as { reportPath?: string }))
    const reportPath = body.reportPath?.trim()
    const report = reportPath ? await loadReportByPath(reportPath) : await loadLatestReport()
    if (!report || !report.savedReportPath) {
      return context.json({ error: 'Report not found' }, 404)
    }

    const state = ensureFixState(report)!
    state.items = report.issues.map((issue, issueIndex) => ({
      issueIndex,
      status: issue.suggestedFix ? 'queued' : 'skipped',
    }))

    const pipeline = new LintPipeline(store, await getLLM(), schema)
    for (const item of state.items) {
      const issue = report.issues[item.issueIndex]
      if (!issue?.suggestedFix) {
        continue
      }
      item.status = 'fixing'
      try {
        await pipeline.fixIssue(issue)
        item.status = 'fixed'
      } catch (error) {
        item.status = 'failed'
        item.error = String(error)
      }
    }
    search.rebuild(await store.readAllPages())
    return context.json({ status: 'completed', path: report.savedReportPath })
  })

  app.get('/fix-status', (context) => {
    const reportPath = context.req.query('path')?.trim()
    if (!reportPath) {
      return context.json({ error: 'Missing report path' }, 400)
    }
    return context.json(
      fixStatusByReportPath.get(reportPath) ?? {
        path: reportPath,
        items: [],
      },
    )
  })

  return app
}
