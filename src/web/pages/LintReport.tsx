import { useEffect, useState } from 'react'
import LogStream from '../components/LogStream'

interface LintIssue {
  type: 'contradiction' | 'orphan' | 'stale' | 'missing-link' | 'link-format'
  description: string
  pages: string[]
  suggestedFix?: string
  detectionMethod?: 'rule-based' | 'llm-review'
  confidence?: number
}

interface Report {
  issues: LintIssue[]
  scannedPages: number
  timestamp: string
  savedReportPath?: string
}

interface ReportSummary {
  savedReportPath: string
  timestamp: string
  scannedPages: number
  issueCount: number
}

interface FixStatusItem {
  issueIndex: number
  status: 'idle' | 'queued' | 'fixing' | 'fixed' | 'failed' | 'skipped'
  error?: string
}

const TYPE_LABELS: Record<LintIssue['type'], string> = {
  contradiction: '矛盾',
  orphan: '孤岛',
  stale: '陈旧',
  'missing-link': '缺失引用',
  'link-format': '链接格式',
}

const TYPE_CLASSES: Record<LintIssue['type'], string> = {
  contradiction: 'bg-rose-100 text-rose-700',
  orphan: 'bg-amber-100 text-amber-700',
  stale: 'bg-slate-200 text-slate-700',
  'missing-link': 'bg-sky-100 text-sky-700',
  'link-format': 'bg-rose-100 text-rose-700',
}

const STATUS_LABELS: Record<FixStatusItem['status'], string> = {
  idle: '待处理',
  queued: '排队中',
  fixing: '修复中',
  fixed: '已修复',
  failed: '修复失败',
  skipped: '不可自动修复',
}

const STATUS_CLASSES: Record<FixStatusItem['status'], string> = {
  idle: 'bg-slate-100 text-slate-600',
  queued: 'bg-amber-100 text-amber-700',
  fixing: 'bg-sky-100 text-sky-700',
  fixed: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-rose-100 text-rose-700',
  skipped: 'bg-slate-100 text-slate-500',
}

const LINT_LOG_FILTERS = ['[lint]', 'Task lint']

export default function LintReport() {
  const [report, setReport] = useState<Report | null>(null)
  const [reportHistory, setReportHistory] = useState<ReportSummary[]>([])
  const [selectedReportPath, setSelectedReportPath] = useState<string | null>(null)
  const [submittingRun, setSubmittingRun] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [fixingAll, setFixingAll] = useState(false)
  const [status, setStatus] = useState<{ running: boolean; pending: number }>({
    running: false,
    pending: 0,
  })
  const [fixingIndex, setFixingIndex] = useState<number | null>(null)
  const [fixStatus, setFixStatus] = useState<Record<number, FixStatusItem['status']>>({})
  const [fixErrors, setFixErrors] = useState<Record<number, string>>({})

  async function loadFixProgress(reportPath: string) {
    const response = await fetch(`/api/lint/fix-status?path=${encodeURIComponent(reportPath)}`)
    if (!response.ok) {
      return
    }

    const payload = (await response.json()) as { items?: FixStatusItem[] }
    if (!payload.items?.length) {
      return
    }

    setFixStatus(Object.fromEntries(payload.items.map((item) => [item.issueIndex, item.status])))
    setFixErrors(
      Object.fromEntries(
        payload.items
          .filter((item) => item.error)
          .map((item) => [item.issueIndex, item.error ?? '']),
      ),
    )
    const hasActive = payload.items.some((item) => item.status === 'queued' || item.status === 'fixing')
    setFixingAll(hasActive)
  }

  async function loadReport(reportPath?: string | null) {
    const endpoint = reportPath ? `/api/lint/report?path=${encodeURIComponent(reportPath)}` : '/api/lint/report'
    const reportResponse = await fetch(endpoint)
    const reportData = (await reportResponse.json()) as { report: Report | null }
    if (reportData.report) {
      setReport(reportData.report)
      setSelectedReportPath(reportData.report.savedReportPath ?? null)
      setFixStatus(
        Object.fromEntries(
          reportData.report.issues.map((issue, index) => [index, issue.suggestedFix ? 'idle' : 'skipped']),
        ),
      )
      setFixErrors({})
    } else {
      setReport(null)
      setSelectedReportPath(null)
      setFixStatus({})
      setFixErrors({})
    }
  }

  async function loadReportHistory() {
    const response = await fetch('/api/lint/reports')
    const payload = (await response.json()) as { reports: ReportSummary[] }
    setReportHistory(payload.reports ?? [])
  }

  useEffect(() => {
    void loadReport()
    void loadReportHistory()

    const poll = window.setInterval(async () => {
      try {
        const response = await fetch('/api/lint/status')
        const payload = (await response.json()) as { running?: boolean; pending?: number }
        setStatus({
          running: Boolean(payload.running),
          pending: payload.pending ?? 0,
        })
      } catch {
        // keep previous status
      }
    }, 2000)

    return () => window.clearInterval(poll)
  }, [])

  useEffect(() => {
    if (!selectedReportPath) {
      return
    }

    const poll = window.setInterval(async () => {
      try {
        await loadFixProgress(selectedReportPath)
      } catch {
        // ignore polling failures
      }
    }, 1200)

    return () => window.clearInterval(poll)
  }, [selectedReportPath])

  async function handleRun() {
    setSubmittingRun(true)
    try {
      await fetch('/api/lint/run', { method: 'POST' })
      const pollId = window.setInterval(async () => {
        try {
          const statusResponse = await fetch('/api/lint/status')
          const statusData = (await statusResponse.json()) as { running?: boolean; pending?: number }
          const running = Boolean(statusData.running)
          const pending = statusData.pending ?? 0
          if (running || pending > 0) {
            return
          }

          window.clearInterval(pollId)
          await loadReport()
          await loadReportHistory()
        } catch {
          // keep polling
        }
      }, 2000)
    } catch {
      // noop
    } finally {
      setSubmittingRun(false)
    }
  }

  async function handleCancel() {
    setCancelling(true)
    try {
      await fetch('/api/lint/cancel', { method: 'POST' })
    } finally {
      setCancelling(false)
    }
  }

  async function handleFix(issueIndex: number) {
    setFixStatus((current) => ({ ...current, [issueIndex]: 'fixing' }))
    setFixErrors((current) => {
      const next = { ...current }
      delete next[issueIndex]
      return next
    })
    setFixingIndex(issueIndex)
    try {
      const response = await fetch('/api/lint/fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ issueIndex, reportPath: selectedReportPath }),
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({ error: '修复失败' }))) as { error?: string }
        throw new Error(payload.error ?? '修复失败')
      }

      setFixStatus((current) => ({ ...current, [issueIndex]: 'fixed' }))
    } catch (error) {
      setFixStatus((current) => ({ ...current, [issueIndex]: 'failed' }))
      setFixErrors((current) => ({ ...current, [issueIndex]: String(error) }))
    } finally {
      setFixingIndex(null)
    }
  }

  async function handleFixAll() {
    if (!selectedReportPath) {
      return
    }

    setFixingAll(true)
    setFixStatus((current) =>
      Object.fromEntries(
        Object.entries(current).map(([index, status]) => [
          Number(index),
          status === 'idle' ? 'queued' : status,
        ]),
      ),
    )

    try {
      const response = await fetch('/api/lint/fix-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reportPath: selectedReportPath }),
      })
      if (!response.ok) {
        const payload = (await response.json().catch(() => ({ error: '批量修复失败' }))) as { error?: string }
        throw new Error(payload.error ?? '批量修复失败')
      }
      await loadFixProgress(selectedReportPath)
    } catch {
      setFixingAll(false)
    } finally {
      await loadReportHistory()
    }
  }

  return (
    <section className="h-full overflow-auto px-8 py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="rounded-[2rem] bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs uppercase tracking-[0.24em] text-slate-400">Lint</p>
              <h2 className="mt-2 text-3xl font-semibold text-slate-950">Wiki 质检报告</h2>
            </div>
            <button
              type="button"
              onClick={() => void handleRun()}
              disabled={submittingRun || status.running}
              className="rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
            >
              {submittingRun ? '提交中...' : status.running ? '质检进行中' : '运行质检'}
            </button>
            <button
              type="button"
              onClick={() => void handleCancel()}
              disabled={cancelling || (!status.running && status.pending === 0)}
              className="rounded-xl border border-rose-300 px-4 py-3 text-sm font-medium text-rose-700 disabled:opacity-50"
            >
              {cancelling ? '中断中...' : '中断质检'}
            </button>
            <button
              type="button"
              onClick={() => void handleFixAll()}
              disabled={
                fixingAll ||
                !report?.issues.some((issue, index) => issue.suggestedFix && (fixStatus[index] ?? 'idle') === 'idle')
              }
              className="rounded-xl border border-emerald-300 px-4 py-3 text-sm font-medium text-emerald-700 disabled:opacity-50"
            >
              {fixingAll ? '批量修复中...' : '一键修复可修问题'}
            </button>
          </div>
          <p className="mt-3 text-sm text-slate-500">
            状态：{status.running ? '运行中' : '空闲'}，排队任务：{status.pending}
          </p>
          {report ? (
            <div className="mt-4 space-y-1 text-sm text-slate-500">
              <p>
                扫描了 {report.scannedPages} 个页面，发现 {report.issues.length} 个问题，时间{' '}
                {new Date(report.timestamp).toLocaleString()}。
              </p>
              {report.savedReportPath ? <p>报告文件：{report.savedReportPath}</p> : null}
            </div>
          ) : null}
        </header>

        <section className="rounded-[2rem] bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-slate-600">历史报告</p>
            <button
              type="button"
              onClick={() => void loadReportHistory()}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100"
            >
              刷新列表
            </button>
          </div>
          <div className="space-y-2">
            {reportHistory.length === 0 ? <p className="text-sm text-slate-400">暂无历史报告</p> : null}
            {reportHistory.map((item) => {
              const active = item.savedReportPath === selectedReportPath
              return (
                <button
                  key={item.savedReportPath}
                  type="button"
                  onClick={() => void loadReport(item.savedReportPath)}
                  className={`block w-full rounded-2xl border px-4 py-3 text-left transition ${
                    active ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-sm font-medium">
                    {new Date(item.timestamp).toLocaleString()} · {item.issueCount} 个问题
                  </div>
                  <div className={`mt-1 text-xs ${active ? 'text-slate-200' : 'text-slate-500'}`}>
                    {item.savedReportPath} · 扫描 {item.scannedPages} 页
                  </div>
                </button>
              )
            })}
          </div>
        </section>

        <div className="space-y-4">
          {report?.issues.length ? (
            report.issues.map((issue, index) => {
              const issueStatus = fixStatus[index] ?? (issue.suggestedFix ? 'idle' : 'skipped')

              return (
                <article key={`${issue.description}-${index}`} className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex-1">
                      <span className={`inline-flex rounded-full px-3 py-1 text-xs font-medium ${TYPE_CLASSES[issue.type]}`}>
                        {TYPE_LABELS[issue.type]}
                      </span>
                      <p className="mt-3 text-slate-800">{issue.description}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {issue.pages.map((page) => (
                          <span key={page} className="rounded-full bg-slate-100 px-3 py-1 text-xs text-slate-600">
                            {page}
                          </span>
                        ))}
                      </div>
                      {issue.suggestedFix ? (
                        <p className="mt-3 text-sm text-slate-500">建议修复：{issue.suggestedFix}</p>
                      ) : null}
                      {issue.detectionMethod ? (
                        <p className="mt-2 text-xs text-slate-400">
                          检测方式: {issue.detectionMethod}
                          {typeof issue.confidence === 'number' ? ` · 置信度 ${issue.confidence}` : ''}
                        </p>
                      ) : null}
                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <span className={`inline-flex rounded-full px-3 py-1 text-xs font-medium ${STATUS_CLASSES[issueStatus]}`}>
                          {STATUS_LABELS[issueStatus]}
                        </span>
                        {fixErrors[index] ? <span className="text-xs text-rose-600">{fixErrors[index]}</span> : null}
                      </div>
                    </div>
                    {issue.suggestedFix ? (
                      <button
                        type="button"
                        onClick={() => void handleFix(index)}
                        disabled={
                          fixingIndex === index ||
                          issueStatus === 'queued' ||
                          issueStatus === 'fixing' ||
                          issueStatus === 'fixed'
                        }
                        className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                      >
                        {fixingIndex === index || issueStatus === 'fixing' ? '修复中...' : '修复'}
                      </button>
                    ) : null}
                  </div>
                </article>
              )
            })
          ) : report ? (
            <div className="rounded-3xl bg-white px-6 py-10 text-center text-slate-400 shadow-sm ring-1 ring-slate-200">
              没有发现问题。
            </div>
          ) : null}
        </div>

        <div className="rounded-[2rem] bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <div className="mb-3">
            <p className="text-sm font-medium text-slate-500">任务日志</p>
          </div>
          <LogStream filters={LINT_LOG_FILTERS} />
        </div>
      </div>
    </section>
  )
}
