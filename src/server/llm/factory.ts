import { ClaudeProvider } from './claude'
import { OllamaProvider } from './ollama'
import { OpenAIProvider } from './openai'
import type { LLMConfig, LLMProvider } from './types'

export function createProvider(config: LLMConfig): LLMProvider {
  switch (config.provider) {
    case 'openai':
      return new OpenAIProvider(config.model, config.apiKey ?? '', config.baseUrl, {
        enableThinking: config.enableThinking,
      })
    case 'claude':
      return new ClaudeProvider(config.model, config.apiKey ?? '')
    case 'ollama':
      return new OllamaProvider(config.model, config.baseUrl)
    default:
      throw new Error(`Unknown LLM provider: ${(config as { provider: string }).provider}`)
  }
}
