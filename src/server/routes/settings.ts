import { Hono } from 'hono'
import type { ModelDiscoveryResult } from '../llm/discovery'
import { getDefaultBaseUrl } from '../llm/discovery'
import type { LLMConfig } from '../llm/types'

interface SettingsRouteDependencies {
  loadConfig: () => Promise<LLMConfig>
  saveConfig: (config: LLMConfig) => Promise<void>
  discoverModels: (config: LLMConfig) => Promise<ModelDiscoveryResult>
}

const VALID_PROVIDERS: LLMConfig['provider'][] = ['openai', 'claude', 'ollama']

export function createSettingsRoutes(deps: SettingsRouteDependencies): Hono {
  const app = new Hono()

  app.get('/llm', async (context) => {
    return context.json({ llm: await deps.loadConfig() })
  })

  app.put('/llm', async (context) => {
    const body = await context.req.json().catch(() => ({} as Partial<LLMConfig>))
    const validation = normalizeLLMConfig(body)
    if (!validation.ok) {
      return context.json({ error: validation.error }, 400)
    }

    await deps.saveConfig(validation.value)
    return context.json({ llm: validation.value })
  })

  app.post('/llm/models', async (context) => {
    const body = await context.req.json().catch(() => ({} as Partial<LLMConfig>))
    const validation = normalizeLLMConfig(body, { requireModel: false })
    if (!validation.ok) {
      return context.json({ error: validation.error }, 400)
    }

    return context.json(await deps.discoverModels(validation.value))
  })

  return app
}

function normalizeLLMConfig(
  value: Partial<LLMConfig>,
  options: { requireModel?: boolean } = {},
): { ok: true; value: LLMConfig } | { ok: false; error: string } {
  if (!value.provider || !VALID_PROVIDERS.includes(value.provider)) {
    return { ok: false, error: 'Invalid provider' }
  }

  if (options.requireModel !== false && !value.model?.trim()) {
    return { ok: false, error: 'Model is required' }
  }

  return {
    ok: true,
    value: {
      provider: value.provider,
      model: value.model?.trim() ?? '',
      apiKey: value.apiKey ?? '',
      baseUrl: value.baseUrl?.trim() || getDefaultBaseUrl(value.provider),
    },
  }
}
