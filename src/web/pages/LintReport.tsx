import { useEffect, useState } from 'react'
import LogStream from '../components/LogStream'

interface LintIssue {
  type: 'contradiction' | 'orphan' | 'stale' | 'missing-link'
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

const TYPE_LABELS: Record<LintIssue['type'], string> = {
  contradiction: '矛盾',
  orphan: '孤岛',
  stale: '陈旧',
  'missing-link': '缺失引用',
}

const TYPE_CLASSES: Record<LintIssue['type'], string> = {
  contradiction: 'bg-rose-100 text-rose-700',
  orphan: 'bg-amber-100 text-amber-700',
  stale: 'bg-slate-200 text-slate-700',
  'missing-link': 'bg-sky-100 text-sky-700',
}

export default function LintReport() {
  const [report, setReport] = useState<Report | null>(null)
  const [submittingRun, setSubmittingRun] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [status, setStatus] = useState<{ running: boolean; pending: number }>({
    running: false,
    pending: 0,
  })
  const [fixingIndex, setFixingIndex] = useState<number | null>(null)

  useEffect(() => {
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
          const reportResponse = await fetch('/api/lint/report')
          const reportData = (await reportResponse.json()) as { report: Report | null }
          if (reportData.report) {
            setReport(reportData.report)
          }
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
    setFixingIndex(issueIndex)
    try {
      await fetch('/api/lint/fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ issueIndex }),
      })

      setReport((current) =>
        current
          ? {
              ...current,
              issues: current.issues.filter((_issue, index) => index !== issueIndex),
            }
          : current,
      )
    } finally {
      setFixingIndex(null)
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

        <div className="space-y-4">
          {report?.issues.length ? (
            report.issues.map((issue, index) => (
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
                  </div>
                  {issue.suggestedFix ? (
                    <button
                      type="button"
                      onClick={() => void handleFix(index)}
                      disabled={fixingIndex === index}
                      className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                    >
                      {fixingIndex === index ? '修复中...' : '修复'}
                    </button>
                  ) : null}
                </div>
              </article>
            ))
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
          <LogStream />
        </div>
      </div>
    </section>
  )
}
