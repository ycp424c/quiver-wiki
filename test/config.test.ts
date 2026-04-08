import fs from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { dirnameFromMetaUrl } from './helpers/path'
import { loadLLMConfig, saveLLMConfig } from '../src/server/config'

const __dirname = dirnameFromMetaUrl(import.meta.url)
const FIXTURE_DIR = path.join(__dirname, 'fixtures/config')
const CONFIG_PATH = path.join(FIXTURE_DIR, 'config.json')

afterEach(async () => {
  await fs.rm(FIXTURE_DIR, { recursive: true, force: true })
  delete process.env.QUIVER_WIKI_CONFIG_PATH
})

describe('saveLLMConfig', () => {
  it('preserves non-llm config fields while updating llm settings', async () => {
    await fs.mkdir(FIXTURE_DIR, { recursive: true })
    await fs.writeFile(
      CONFIG_PATH,
      JSON.stringify(
        {
          llm: {
            provider: 'openai',
            model: 'gpt-4o',
            apiKey: 'old-key',
            baseUrl: 'https://api.openai.com/v1',
            contextWindowTokens: 32768,
            enableThinking: true,
          },
          quiverPath: '../Quiver.qvlibrary',
          wikiPath: './wiki',
          externalPath: './external',
          port: 3000,
        },
        null,
        2,
      ),
    )
    process.env.QUIVER_WIKI_CONFIG_PATH = CONFIG_PATH

    await saveLLMConfig({
      provider: 'ollama',
      model: 'llama3.2',
      apiKey: '',
      baseUrl: 'http://localhost:11434',
      contextWindowTokens: 65536,
      enableThinking: false,
    })

    const raw = JSON.parse(await fs.readFile(CONFIG_PATH, 'utf8')) as {
      llm: {
        provider: string
        model: string
        apiKey?: string
        baseUrl?: string
        contextWindowTokens?: number
        enableThinking?: boolean
      }
      quiverPath: string
      wikiPath: string
      externalPath: string
      port: number
    }

    expect(raw.llm).toEqual({
      provider: 'ollama',
      model: 'llama3.2',
      apiKey: '',
      baseUrl: 'http://localhost:11434',
      contextWindowTokens: 65536,
      enableThinking: false,
    })
    expect(raw.quiverPath).toBe('../Quiver.qvlibrary')
    expect(raw.wikiPath).toBe('./wiki')
    expect(raw.externalPath).toBe('./external')
    expect(raw.port).toBe(3000)
  })
})

describe('loadLLMConfig', () => {
  it('reads only the llm config block', async () => {
    await fs.mkdir(FIXTURE_DIR, { recursive: true })
    await fs.writeFile(
      CONFIG_PATH,
      JSON.stringify(
        {
          llm: {
            provider: 'claude',
            model: 'claude-sonnet-4-20250514',
            apiKey: 'test-key',
            baseUrl: 'https://api.anthropic.com',
            contextWindowTokens: 200000,
            enableThinking: true,
          },
          quiverPath: '../Quiver.qvlibrary',
          wikiPath: './wiki',
          externalPath: './external',
          port: 3000,
        },
        null,
        2,
      ),
    )
    process.env.QUIVER_WIKI_CONFIG_PATH = CONFIG_PATH

    await expect(loadLLMConfig()).resolves.toEqual({
      provider: 'claude',
      model: 'claude-sonnet-4-20250514',
      apiKey: 'test-key',
      baseUrl: 'https://api.anthropic.com',
      contextWindowTokens: 200000,
      enableThinking: true,
    })
  })
})
