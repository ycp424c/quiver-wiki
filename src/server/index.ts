import fs from 'node:fs/promises'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { WebSocketServer } from 'ws'
import { loadConfig, loadLLMConfig, loadSchema, saveLLMConfig } from './config'
import { IngestPipeline } from './core/ingest'
import { WikiSearch } from './core/search'
import { WikiStore } from './core/wiki-store'
import { createProvider } from './llm/factory'
import { discoverModels } from './llm/discovery'
import { TaskQueue } from './queue'
import { createIngestRoutes } from './routes/ingest'
import { createLintRoutes } from './routes/lint'
import { createQueryRoutes } from './routes/query'
import { createSettingsRoutes } from './routes/settings'
import { createWikiRoutes } from './routes/wiki'
import { SourcesState } from './sources-state'

async function ensureProjectDirs(wikiPath: string, externalPath: string): Promise<void> {
  await fs.mkdir(path.join(wikiPath, 'topics'), { recursive: true })
  await fs.mkdir(path.join(wikiPath, 'entities'), { recursive: true })
  await fs.mkdir(externalPath, { recursive: true })
}

export async function createApp() {
  const config = await loadConfig()
  const schema = await loadSchema()
  await ensureProjectDirs(config.wikiPath, config.externalPath)

  const store = new WikiStore(config.wikiPath)
  const search = new WikiSearch()
  const queue = new TaskQueue()
  const state = await SourcesState.load(path.resolve(process.cwd(), 'sources-state.json'))
  const allPages = await store.readAllPages()
  search.rebuild(allPages)

  if (!(await store.readIndex())) {
    await store.writeIndex('# Quiver Wiki Index\n\n')
  }

  const app = new Hono()
  const getLLM = async () => createProvider(await loadLLMConfig())
  app.route('/api/wiki', createWikiRoutes(store, search))
  app.route('/api/settings', createSettingsRoutes({
    loadConfig: loadLLMConfig,
    saveConfig: saveLLMConfig,
    discoverModels,
  }))
  app.route('/api/ingest', createIngestRoutes(config, store, search, state, getLLM, queue, schema, loadLLMConfig))
  app.route('/api/query', createQueryRoutes(store, search, getLLM, schema))
  app.route('/api/lint', createLintRoutes(store, search, getLLM, queue, schema))

  app.use('/assets/*', serveStatic({ root: './dist/web' }))
  app.use('/favicon.ico', serveStatic({ root: './dist/web' }))
  app.get('/', serveStatic({ path: './dist/web/index.html' }))
  app.get('/*', async (context, next) => {
    if (context.req.path.startsWith('/api/')) {
      return next()
    }
    return serveStatic({ path: './dist/web/index.html' })(context, next)
  })

  return { app, config, queue }
}

async function main(): Promise<void> {
  const { app, config, queue } = await createApp()
  const server = serve(
    {
      fetch: app.fetch,
      port: config.port,
    },
    (info) => {
      console.log(`Quiver Wiki server running at http://localhost:${info.port}`)
    },
  )

  const wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/ws') {
      socket.destroy()
      return
    }

    wss.handleUpgrade(request, socket, head, (websocket) => {
      wss.emit('connection', websocket, request)
    })
  })

  queue.onEvent((message) => {
    const payload = JSON.stringify({ type: 'task-event', message })
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) {
        client.send(payload)
      }
    }
  })
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
