import { Hono } from 'hono'
import type { AppConfig } from '../config'
import { IngestPipeline } from '../core/ingest'
import type { WikiSearch } from '../core/search'
import type { WikiStore } from '../core/wiki-store'
import type { LLMProvider } from '../llm/types'
import { TaskQueue } from '../queue'
import { scanExternalDir } from '../sources/external'
import { scanQuiverLibrary } from '../sources/quiver'
import { diffSources, SourcesState } from '../sources-state'
import type { LLMConfig } from '../llm/types'

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`
  }
  if (durationMs < 60_000) {
    return `${(durationMs / 1000).toFixed(1)}s`
  }
  const minutes = Math.floor(durationMs / 60_000)
  const seconds = Math.round((durationMs % 60_000) / 1000)
  return `${minutes}m${seconds}s`
}

async function withHeartbeat<T>(options: {
  emit: (message: string) => void
  heartbeatMessage: string
  task: () => Promise<T>
  intervalMs?: number
  signal?: AbortSignal
}): Promise<T> {
  const startedAt = Date.now()
  const intervalMs = options.intervalMs ?? 10_000
  const timer = setInterval(() => {
    options.emit(`${options.heartbeatMessage}（已耗时 ${formatDuration(Date.now() - startedAt)}）`)
  }, intervalMs)
  let abortListener: (() => void) | null = null
  if (options.signal?.aborted) {
    clearInterval(timer)
    throw new Error('任务已中断')
  }

  try {
    const taskPromise = options.task()
    if (!options.signal) {
      return await taskPromise
    }

    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortListener = () => reject(new Error('任务已中断'))
      options.signal?.addEventListener('abort', abortListener, { once: true })
    })

    return await Promise.race([taskPromise, abortPromise])
  } finally {
    if (options.signal && abortListener) {
      options.signal.removeEventListener('abort', abortListener)
    }
    clearInterval(timer)
  }
}

export function createIngestRoutes(
  config: AppConfig,
  store: WikiStore,
  search: WikiSearch,
  state: SourcesState,
  getLLM: () => Promise<LLMProvider>,
  queue: TaskQueue,
  schema: string,
  getLLMConfig?: () => Promise<LLMConfig>,
): Hono {
  const app = new Hono()

  app.post('/scan', async (context) => {
    let notes
    try {
      notes = await scanQuiverLibrary(config.quiverPath)
    } catch (error) {
      return context.json({ error: `无法扫描 Quiver 目录: ${String(error)}` }, 400)
    }

    const externalDocs = await scanExternalDir(config.externalPath)
    const diff = diffSources(notes, state)

    return context.json({
      quiver: {
        total: notes.length,
        added: diff.added.length,
        modified: diff.modified.length,
        unchanged: diff.unchanged.length,
      },
      external: { total: externalDocs.length },
    })
  })

  app.post('/run', async (context) => {
    const body = await context.req.json().catch(() => ({} as { forceUuids?: string[] }))
    const forceUuids = body.forceUuids ?? []

    queue.enqueue('ingest', async (emit, control) => {
      const ingestStartedAt = Date.now()
      emit('[ingest/task] 接收到 ingest 任务，开始扫描 Quiver 目录...')
      control.throwIfCancelled()

      let notes
      const scanStartedAt = Date.now()
      try {
        notes = await withHeartbeat({
          emit,
          heartbeatMessage: '[ingest/task] Quiver 扫描仍在进行...',
          task: () => scanQuiverLibrary(config.quiverPath),
          signal: control.signal,
        })
        emit(
          `[ingest/task] Quiver 扫描完成 notes=${notes.length} 耗时=${formatDuration(Date.now() - scanStartedAt)}`,
        )
      } catch (error) {
        if (control.isCancelled()) {
          emit('[ingest/task] 扫描阶段已中断')
          throw error
        }
        emit(`[ingest/task] 无法扫描 Quiver 目录: ${String(error)}`)
        return
      }

      const diff = diffSources(notes, state)
      const queuedNotes = [...diff.added, ...diff.modified]
      const forcedNotes = notes.filter(
        (note) => forceUuids.includes(note.uuid) && !queuedNotes.some((queued) => queued.uuid === note.uuid),
      )
      const toIngest = [...queuedNotes, ...forcedNotes]
      emit(
        `[ingest/task] diff 结果 added=${diff.added.length} modified=${diff.modified.length} unchanged=${diff.unchanged.length} force=${forcedNotes.length} queued=${toIngest.length}`,
      )
      control.throwIfCancelled()

      emit('[ingest/task] 初始化 LLM provider...')
      const llmStartedAt = Date.now()
      const [provider, llmConfig] = await Promise.all([getLLM(), getLLMConfig ? getLLMConfig() : Promise.resolve(undefined)])
      const pipeline = new IngestPipeline(store, search, state, provider, schema, {
        contextWindowTokens: llmConfig?.contextWindowTokens,
      })
      emit(`[ingest/task] LLM provider 初始化完成，耗时=${formatDuration(Date.now() - llmStartedAt)}`)
      control.throwIfCancelled()

      emit(`[ingest/task] 开始摄入 ${toIngest.length} 篇笔记`)

      for (const [index, note] of toIngest.entries()) {
        control.throwIfCancelled()
        const notePrefix = `[${index + 1}/${toIngest.length}]`
        const noteStartedAt = Date.now()
        emit(`${notePrefix} 开始摄入: ${note.title} (${note.uuid})`)
        try {
          const result = await withHeartbeat({
            emit: (message) => emit(`${notePrefix} ${message}`),
            heartbeatMessage: '[ingest/note] 当前笔记仍在处理...',
            task: () =>
              pipeline.ingestNote(
                note,
                (message) => emit(`${notePrefix} ${message}`),
                { signal: control.signal },
              ),
            intervalMs: 15_000,
            signal: control.signal,
          })
          const realtimeStateSaveStartedAt = Date.now()
          emit(`${notePrefix} [ingest/state] 开始实时落盘 sources-state.json...`)
          await withHeartbeat({
            emit: (message) => emit(`${notePrefix} ${message}`),
            heartbeatMessage: '[ingest/state] 正在实时落盘 sources-state.json...',
            task: () => state.save(),
            signal: control.signal,
          })
          emit(
            `${notePrefix} [ingest/state] 实时落盘完成，耗时=${formatDuration(Date.now() - realtimeStateSaveStartedAt)}`,
          )
          emit(
            `${notePrefix} 完成: ${result.summary} | pagesAffected=${result.pagesAffected.length} 耗时=${formatDuration(Date.now() - noteStartedAt)}`,
          )
        } catch (error) {
          if (control.isCancelled()) {
            emit(`${notePrefix} 已中断: ${note.title}`)
            throw error
          }
          emit(
            `${notePrefix} 失败: ${note.title} — ${String(error)} | 耗时=${formatDuration(Date.now() - noteStartedAt)}`,
          )
        }
      }

      control.throwIfCancelled()
      const stateSaveStartedAt = Date.now()
      emit('[ingest/task] 开始最终兜底落盘 sources-state.json...')
      await withHeartbeat({
        emit,
        heartbeatMessage: '[ingest/task] 正在最终兜底落盘 sources-state.json...',
        task: () => state.save(),
        signal: control.signal,
      })
      emit(`[ingest/task] sources-state.json 最终兜底落盘完成，耗时=${formatDuration(Date.now() - stateSaveStartedAt)}`)
      emit(`[ingest/task] 摄入完成，共处理 ${toIngest.length} 篇笔记，总耗时=${formatDuration(Date.now() - ingestStartedAt)}`)
    })

    return context.json({ status: 'queued' })
  })

  app.post('/cancel', (context) => {
    const result = queue.cancel('ingest')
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
    return context.json(queue.getTaskStatus('ingest'))
  })

  return app
}
