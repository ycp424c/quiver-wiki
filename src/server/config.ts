import fs from 'node:fs/promises'
import path from 'node:path'
import type { LLMConfig } from './llm/types'

export interface AppConfig {
  llm: LLMConfig
  quiverPath: string
  wikiPath: string
  externalPath: string
  port: number
}

interface AppConfigFile {
  llm: LLMConfig
  quiverPath: string
  wikiPath: string
  externalPath: string
  port?: number
}

function getConfigPath(): string {
  return process.env.QUIVER_WIKI_CONFIG_PATH
    ? path.resolve(process.env.QUIVER_WIKI_CONFIG_PATH)
    : path.resolve(process.cwd(), 'config.json')
}

const SCHEMA_PATH = path.resolve(process.cwd(), 'schema.md')

export async function loadConfig(): Promise<AppConfig> {
  const parsed = await loadConfigFile()

  return {
    llm: parsed.llm,
    quiverPath: path.resolve(process.cwd(), parsed.quiverPath),
    wikiPath: path.resolve(process.cwd(), parsed.wikiPath),
    externalPath: path.resolve(process.cwd(), parsed.externalPath),
    port: parsed.port ?? 3000,
  }
}

export async function loadSchema(): Promise<string> {
  return fs.readFile(SCHEMA_PATH, 'utf8')
}

export async function loadLLMConfig(): Promise<LLMConfig> {
  const parsed = await loadConfigFile()
  return parsed.llm
}

export async function saveLLMConfig(llm: LLMConfig): Promise<void> {
  const configPath = getConfigPath()
  const parsed = await loadConfigFile()
  const nextConfig: AppConfigFile = {
    ...parsed,
    llm,
  }

  await fs.mkdir(path.dirname(configPath), { recursive: true })
  await fs.writeFile(configPath, JSON.stringify(nextConfig, null, 2))
}

async function loadConfigFile(): Promise<AppConfigFile> {
  const raw = await fs.readFile(getConfigPath(), 'utf8')
  return JSON.parse(raw) as AppConfigFile
}
