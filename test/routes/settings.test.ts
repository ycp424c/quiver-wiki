import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'
import type { LLMConfig } from '../../src/server/llm/types'
import { createSettingsRoutes } from '../../src/server/routes/settings'

describe('createSettingsRoutes', () => {
  it('returns current llm config', async () => {
    const app = new Hono()
    app.route(
      '/api/settings',
      createSettingsRoutes({
        loadConfig: async () => ({
          provider: 'openai',
          model: 'gpt-4o',
          apiKey: 'secret',
          baseUrl: 'https://api.openai.com/v1',
          contextWindowTokens: 128000,
          enableThinking: false,
        }),
        saveConfig: async () => {},
        discoverModels: async () => ({ models: ['gpt-4o'], source: 'remote' }),
      }),
    )

    const response = await app.request('/api/settings/llm')
    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      llm: {
        provider: 'openai',
        model: 'gpt-4o',
        apiKey: 'secret',
        baseUrl: 'https://api.openai.com/v1',
        contextWindowTokens: 128000,
        enableThinking: false,
      },
    })
  })

  it('saves valid llm config payload', async () => {
    const saveConfig = vi.fn<(config: LLMConfig) => Promise<void>>().mockResolvedValue()
    const app = new Hono()
    app.route(
      '/api/settings',
      createSettingsRoutes({
        loadConfig: async () => ({
          provider: 'openai',
          model: 'gpt-4o',
          apiKey: 'secret',
          baseUrl: 'https://api.openai.com/v1',
          contextWindowTokens: 128000,
          enableThinking: false,
        }),
        saveConfig,
        discoverModels: async () => ({ models: ['gpt-4o'], source: 'remote' }),
      }),
    )

    const response = await app.request('/api/settings/llm', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'ollama',
        model: 'llama3.2',
        apiKey: '',
        baseUrl: 'http://localhost:11434',
        contextWindowTokens: 65536,
        enableThinking: true,
      }),
    })

    expect(response.status).toBe(200)
    expect(saveConfig).toHaveBeenCalledWith({
      provider: 'ollama',
      model: 'llama3.2',
      apiKey: '',
      baseUrl: 'http://localhost:11434',
      contextWindowTokens: 65536,
      enableThinking: true,
    })
  })

  it('rejects invalid provider', async () => {
    const app = new Hono()
    app.route(
      '/api/settings',
      createSettingsRoutes({
        loadConfig: async () => ({
          provider: 'openai',
          model: 'gpt-4o',
          apiKey: 'secret',
          baseUrl: 'https://api.openai.com/v1',
          contextWindowTokens: 128000,
          enableThinking: false,
        }),
        saveConfig: async () => {},
        discoverModels: async () => ({ models: ['gpt-4o'], source: 'remote' }),
      }),
    )

    const response = await app.request('/api/settings/llm', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'bad-provider',
        model: 'gpt-4o',
        apiKey: 'secret',
        baseUrl: 'https://api.openai.com/v1',
      }),
    })

    expect(response.status).toBe(400)
  })

  it('returns discovered models with fallback metadata', async () => {
    const app = new Hono()
    app.route(
      '/api/settings',
      createSettingsRoutes({
        loadConfig: async () => ({
          provider: 'openai',
          model: 'gpt-4o',
          apiKey: 'secret',
          baseUrl: 'https://api.openai.com/v1',
          contextWindowTokens: 128000,
          enableThinking: false,
        }),
        saveConfig: async () => {},
        discoverModels: async () => ({
          models: [],
          source: 'manual-only',
          error: 'Missing API key',
        }),
      }),
    )

    const response = await app.request('/api/settings/llm/models', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        model: 'gpt-4o',
        apiKey: '',
        baseUrl: 'https://api.openai.com/v1',
        contextWindowTokens: 128000,
        enableThinking: false,
      }),
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({
      models: [],
      source: 'manual-only',
      error: 'Missing API key',
    })
  })

  it('fills default context window tokens when missing', async () => {
    const saveConfig = vi.fn<(config: LLMConfig) => Promise<void>>().mockResolvedValue()
    const app = new Hono()
    app.route(
      '/api/settings',
      createSettingsRoutes({
        loadConfig: async () => ({
          provider: 'openai',
          model: 'gpt-4o',
          apiKey: '',
          baseUrl: 'https://api.openai.com/v1',
          enableThinking: false,
        }),
        saveConfig,
        discoverModels: async () => ({ models: ['gpt-4o'], source: 'remote' }),
      }),
    )

    const response = await app.request('/api/settings/llm', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        model: 'gpt-4o',
        apiKey: '',
        baseUrl: 'https://api.openai.com/v1',
        enableThinking: true,
      }),
    })

    expect(response.status).toBe(200)
    expect(saveConfig).toHaveBeenCalledWith({
      provider: 'openai',
      model: 'gpt-4o',
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      contextWindowTokens: 128000,
      enableThinking: true,
    })
  })

  it('rejects invalid context window token values', async () => {
    const app = new Hono()
    app.route(
      '/api/settings',
      createSettingsRoutes({
        loadConfig: async () => ({
          provider: 'openai',
          model: 'gpt-4o',
          apiKey: '',
          baseUrl: 'https://api.openai.com/v1',
          enableThinking: false,
        }),
        saveConfig: async () => {},
        discoverModels: async () => ({ models: ['gpt-4o'], source: 'remote' }),
      }),
    )

    const response = await app.request('/api/settings/llm', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        model: 'gpt-4o',
        apiKey: '',
        baseUrl: 'https://api.openai.com/v1',
        contextWindowTokens: 100,
        enableThinking: false,
      }),
    })

    expect(response.status).toBe(400)
    await expect(response.json()).resolves.toMatchObject({
      error: expect.stringContaining('contextWindowTokens'),
    })
  })

  it('fills default thinking flag when missing', async () => {
    const saveConfig = vi.fn<(config: LLMConfig) => Promise<void>>().mockResolvedValue()
    const app = new Hono()
    app.route(
      '/api/settings',
      createSettingsRoutes({
        loadConfig: async () => ({
          provider: 'openai',
          model: 'gpt-4o',
          apiKey: '',
          baseUrl: 'https://api.openai.com/v1',
          contextWindowTokens: 128000,
          enableThinking: false,
        }),
        saveConfig,
        discoverModels: async () => ({ models: ['gpt-4o'], source: 'remote' }),
      }),
    )

    const response = await app.request('/api/settings/llm', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'openai',
        model: 'gpt-4o',
        apiKey: '',
        baseUrl: 'https://api.openai.com/v1',
        contextWindowTokens: 128000,
      }),
    })

    expect(response.status).toBe(200)
    expect(saveConfig).toHaveBeenCalledWith({
      provider: 'openai',
      model: 'gpt-4o',
      apiKey: '',
      baseUrl: 'https://api.openai.com/v1',
      contextWindowTokens: 128000,
      enableThinking: false,
    })
  })
})
