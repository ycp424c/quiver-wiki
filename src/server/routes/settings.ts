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
const DEFAULT_CONTEXT_WINDOW_TOKENS = 128_000
const DEFAULT_ENABLE_THINKING = false
const MIN_CONTEXT_WINDOW_TOKENS = 2_048
const MAX_CONTEXT_WINDOW_TOKENS = 2_000_000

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

  const parsedContextWindowTokens = parseContextWindowTokens(value.contextWindowTokens)
  if (!parsedContextWindowTokens.ok) {
    return { ok: false, error: parsedContextWindowTokens.error }
  }

  return {
    ok: true,
    value: {
      provider: value.provider,
      model: value.model?.trim() ?? '',
      apiKey: value.apiKey ?? '',
      baseUrl: value.baseUrl?.trim() || getDefaultBaseUrl(value.provider),
      contextWindowTokens: parsedContextWindowTokens.value,
      enableThinking: typeof value.enableThinking === 'boolean' ? value.enableThinking : DEFAULT_ENABLE_THINKING,
    },
  }
}

function parseContextWindowTokens(
  value: unknown,
): { ok: true; value: number } | { ok: false; error: string } {
  if (value === undefined || value === null || value === '') {
    return { ok: true, value: DEFAULT_CONTEXT_WINDOW_TOKENS }
  }

  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) {
    return { ok: false, error: 'contextWindowTokens must be a number' }
  }

  const normalized = Math.trunc(parsed)
  if (normalized < MIN_CONTEXT_WINDOW_TOKENS || normalized > MAX_CONTEXT_WINDOW_TOKENS) {
    return {
      ok: false,
      error: `contextWindowTokens must be between ${MIN_CONTEXT_WINDOW_TOKENS} and ${MAX_CONTEXT_WINDOW_TOKENS}`,
    }
  }

  return { ok: true, value: normalized }
}
