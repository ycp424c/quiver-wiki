import Anthropic from '@anthropic-ai/sdk'
import OpenAI from 'openai'
import type { LLMConfig } from './types'

export interface ModelDiscoveryResult {
  models: string[]
  source: 'remote' | 'manual-only'
  error?: string
}

const DEFAULT_BASE_URLS: Record<LLMConfig['provider'], string> = {
  openai: 'https://api.openai.com/v1',
  claude: 'https://api.anthropic.com',
  ollama: 'http://localhost:11434',
}

export function getDefaultBaseUrl(provider: LLMConfig['provider']): string {
  return DEFAULT_BASE_URLS[provider]
}

export async function discoverModels(config: LLMConfig): Promise<ModelDiscoveryResult> {
  if ((config.provider === 'openai' || config.provider === 'claude') && !config.apiKey) {
    return {
      models: [],
      source: 'manual-only',
      error: 'Missing API key',
    }
  }

  try {
    switch (config.provider) {
      case 'openai':
        return {
          models: await discoverOpenAIModels(config),
          source: 'remote',
        }
      case 'claude':
        return {
          models: await discoverClaudeModels(config),
          source: 'remote',
        }
      case 'ollama':
        return {
          models: await discoverOllamaModels(config),
          source: 'remote',
        }
      default:
        return {
          models: [],
          source: 'manual-only',
          error: `Unsupported provider: ${(config as { provider: string }).provider}`,
        }
    }
  } catch (error) {
    return {
      models: [],
      source: 'manual-only',
      error: String(error),
    }
  }
}

async function discoverOpenAIModels(config: LLMConfig): Promise<string[]> {
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl || getDefaultBaseUrl('openai'),
  })
  const page = await client.models.list()
  return uniqueSorted(page.data.map((model) => model.id))
}

async function discoverClaudeModels(config: LLMConfig): Promise<string[]> {
  const client = new Anthropic({
    apiKey: config.apiKey ?? '',
    baseURL: config.baseUrl || getDefaultBaseUrl('claude'),
  })
  const page = await client.models.list()
  return uniqueSorted(page.data.map((model) => model.id))
}

interface OllamaTagsResponse {
  models?: Array<{
    name?: string
    model?: string
  }>
}

async function discoverOllamaModels(config: LLMConfig): Promise<string[]> {
  const response = await fetch(`${config.baseUrl || getDefaultBaseUrl('ollama')}/api/tags`)
  if (!response.ok) {
    throw new Error(`Failed to fetch Ollama models: ${response.status}`)
  }

  const data = (await response.json()) as OllamaTagsResponse
  return uniqueSorted(
    (data.models ?? [])
      .map((model) => model.name || model.model)
      .filter((model): model is string => Boolean(model)),
  )
}

function uniqueSorted(models: string[]): string[] {
  return [...new Set(models)].sort((left, right) => left.localeCompare(right))
}
