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

export function createIngestRoutes(
  config: AppConfig,
  store: WikiStore,
  search: WikiSearch,
  state: SourcesState,
  getLLM: () => Promise<LLMProvider>,
  queue: TaskQueue,
  schema: string,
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

    queue.enqueue('ingest', async (emit) => {
      let notes
      try {
        notes = await scanQuiverLibrary(config.quiverPath)
      } catch (error) {
        emit(`无法扫描 Quiver 目录: ${String(error)}`)
        return
      }

      const diff = diffSources(notes, state)
      const queuedNotes = [...diff.added, ...diff.modified]
      const forcedNotes = notes.filter(
        (note) => forceUuids.includes(note.uuid) && !queuedNotes.some((queued) => queued.uuid === note.uuid),
      )
      const toIngest = [...queuedNotes, ...forcedNotes]
      const pipeline = new IngestPipeline(store, search, state, await getLLM(), schema)

      emit(`开始摄入 ${toIngest.length} 篇笔记`)

      for (const [index, note] of toIngest.entries()) {
        emit(`[${index + 1}/${toIngest.length}] 正在摄入: ${note.title}`)
        try {
          const result = await pipeline.ingestNote(note)
          emit(`[${index + 1}/${toIngest.length}] 完成: ${result.summary}`)
        } catch (error) {
          emit(`[${index + 1}/${toIngest.length}] 失败: ${note.title} — ${String(error)}`)
        }
      }

      await state.save()
      emit(`摄入完成，共处理 ${toIngest.length} 篇笔记`)
    })

    return context.json({ status: 'queued' })
  })

  app.get('/status', (context) => {
    return context.json(queue.getStatus())
  })

  return app
}
