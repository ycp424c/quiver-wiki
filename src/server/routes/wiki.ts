import { Hono } from 'hono'
import type { WikiSearch } from '../core/search'
import { extractPageTitle, type WikiStore } from '../core/wiki-store'

export function createWikiRoutes(store: WikiStore, search: WikiSearch): Hono {
  const app = new Hono()

  app.get('/pages', async (context) => {
    const pages = (await store.readAllPages()).map((page) => ({
      path: page.path,
      title: extractPageTitle(page),
    }))
    return context.json({ pages })
  })

  app.get('/pages/*', async (context) => {
    const pagePath = context.req.path.replace('/api/wiki/pages/', '')
    const content = await store.readPage(pagePath)
    if (!content) {
      return context.json({ error: 'Page not found' }, 404)
    }

    return context.json({
      path: pagePath,
      title: extractPageTitle({ path: pagePath, content }),
      content,
    })
  })

  app.get('/index', async (context) => {
    const content = (await store.readIndex()) ?? ''
    return context.json({ path: 'index.md', title: 'Index', content })
  })

  app.get('/log', async (context) => {
    return context.json({ content: (await store.readPage('log.md')) ?? '' })
  })

  app.get('/search', (context) => {
    const query = context.req.query('q') ?? ''
    return context.json({ results: query ? search.query(query) : [] })
  })

  return app
}
