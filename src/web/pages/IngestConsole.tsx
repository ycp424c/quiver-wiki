import { useEffect, useState } from 'react'
import LogStream from '../components/LogStream'

interface ScanResult {
  quiver: {
    total: number
    added: number
    modified: number
    unchanged: number
  }
  external: {
    total: number
  }
}

export default function IngestConsole() {
  const [scanResult, setScanResult] = useState<ScanResult | null>(null)
  const [scanning, setScanning] = useState(false)
  const [submittingIngest, setSubmittingIngest] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [status, setStatus] = useState<{ running: boolean; pending: number }>({
    running: false,
    pending: 0,
  })

  useEffect(() => {
    const poll = window.setInterval(async () => {
      try {
        const response = await fetch('/api/ingest/status')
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

  async function handleScan() {
    setScanning(true)
    try {
      const response = await fetch('/api/ingest/scan', { method: 'POST' })
      setScanResult((await response.json()) as ScanResult)
    } finally {
      setScanning(false)
    }
  }

  async function handleIngest() {
    setSubmittingIngest(true)
    try {
      await fetch('/api/ingest/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      })
    } finally {
      setSubmittingIngest(false)
    }
  }

  async function handleCancel() {
    setCancelling(true)
    try {
      await fetch('/api/ingest/cancel', { method: 'POST' })
    } finally {
      setCancelling(false)
    }
  }

  const ingestRunning = status.running
  const ingestQueued = status.pending > 0

  return (
    <section className="h-full overflow-auto px-8 py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <header className="rounded-[2rem] bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <p className="text-xs uppercase tracking-[0.24em] text-slate-400">Ingest</p>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-3xl font-semibold text-slate-950">知识摄入控制台</h2>
              <p className="mt-2 text-sm text-slate-500">扫描 Quiver 与外部文档变更，批量写入 Wiki。</p>
            </div>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => void handleScan()}
                disabled={scanning}
                className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-medium text-slate-700 disabled:opacity-50"
              >
                {scanning ? '扫描中...' : '扫描变更'}
              </button>
              <button
                type="button"
                onClick={() => void handleIngest()}
                disabled={submittingIngest || ingestRunning}
                className="rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
              >
                {submittingIngest ? '提交中...' : ingestRunning ? '摄入进行中' : '开始摄入'}
              </button>
              <button
                type="button"
                onClick={() => void handleCancel()}
                disabled={cancelling || (!ingestRunning && !ingestQueued)}
                className="rounded-xl border border-rose-300 px-4 py-3 text-sm font-medium text-rose-700 disabled:opacity-50"
              >
                {cancelling ? '中断中...' : '中断摄入'}
              </button>
            </div>
          </div>
          <p className="mt-3 text-sm text-slate-500">
            状态：{ingestRunning ? '运行中' : '空闲'}，排队任务：{status.pending}
          </p>
        </header>

        {scanResult ? (
          <div className="grid gap-4 md:grid-cols-5">
            <StatCard label="Quiver 总笔记" value={scanResult.quiver.total} />
            <StatCard label="新增" value={scanResult.quiver.added} tone="green" />
            <StatCard label="已修改" value={scanResult.quiver.modified} tone="amber" />
            <StatCard label="无变化" value={scanResult.quiver.unchanged} tone="slate" />
            <StatCard label="外部文档" value={scanResult.external.total} />
          </div>
        ) : null}

        <div className="rounded-[2rem] bg-white p-6 shadow-sm ring-1 ring-slate-200">
          <div className="mb-3">
            <p className="text-sm font-medium text-slate-500">实时日志</p>
          </div>
          <LogStream />
        </div>
      </div>
    </section>
  )
}

function StatCard({
  label,
  value,
  tone = 'default',
}: {
  label: string
  value: number
  tone?: 'default' | 'green' | 'amber' | 'slate'
}) {
  const toneClass =
    tone === 'green'
      ? 'text-emerald-600'
      : tone === 'amber'
        ? 'text-amber-600'
        : tone === 'slate'
          ? 'text-slate-400'
          : 'text-slate-900'

  return (
    <div className="rounded-3xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <div className={`text-3xl font-semibold ${toneClass}`}>{value}</div>
      <div className="mt-2 text-sm text-slate-500">{label}</div>
    </div>
  )
}
