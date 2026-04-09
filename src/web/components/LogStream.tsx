import { useEffect, useRef, useState } from 'react'

export default function LogStream({ filters }: { filters?: string[] }) {
  const [logs, setLogs] = useState<string[]>([])
  const bottomRef = useRef<HTMLDivElement>(null)
  const filtersRef = useRef<string[] | undefined>(filters)

  useEffect(() => {
    filtersRef.current = filters
  }, [filters])

  useEffect(() => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(`${protocol}//${window.location.host}/ws`)

    socket.onmessage = (event) => {
      const payload = JSON.parse(event.data) as { type?: string; message?: string }
      if (payload.type === 'task-event' && payload.message) {
        const activeFilters = filtersRef.current
        if (activeFilters?.length && !activeFilters.some((filter) => payload.message!.includes(filter))) {
          return
        }
        setLogs((current) => [...current, payload.message!])
      }
    }

    return () => socket.close()
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [logs])

  return (
    <div className="h-72 overflow-y-auto rounded-2xl bg-slate-950 p-4 font-mono text-sm text-emerald-300 shadow-lg">
      {logs.length === 0 ? <p className="text-slate-500">等待任务日志...</p> : null}
      {logs.map((log, index) => (
        <div key={`${log}-${index}`} className="py-0.5">
          {log}
        </div>
      ))}
      <div ref={bottomRef} />
    </div>
  )
}
