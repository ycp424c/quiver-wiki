import { describe, expect, it } from 'vitest'
import { createProvider } from '../../src/server/llm/factory'

describe('createProvider', () => {
  it('creates OpenAI provider', () => {
    const provider = createProvider({
      provider: 'openai',
      model: 'gpt-4o',
      apiKey: 'test-key',
      baseUrl: 'https://api.openai.com/v1',
    })
    expect(provider).toBeDefined()
    expect(provider.chat).toBeTypeOf('function')
  })

  it('creates Claude provider', () => {
    const provider = createProvider({
      provider: 'claude',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'test-key',
    })
    expect(provider).toBeDefined()
  })

  it('creates Ollama provider', () => {
    const provider = createProvider({
      provider: 'ollama',
      model: 'llama3',
    })
    expect(provider).toBeDefined()
  })

  it('throws on unknown provider', () => {
    expect(() => createProvider({ provider: 'unknown' as never, model: 'x' })).toThrow(
      'Unknown LLM provider',
    )
  })
})
