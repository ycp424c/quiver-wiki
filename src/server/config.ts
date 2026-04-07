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

const CONFIG_PATH = path.resolve(process.cwd(), 'config.json')
const SCHEMA_PATH = path.resolve(process.cwd(), 'schema.md')

export async function loadConfig(): Promise<AppConfig> {
  const raw = await fs.readFile(CONFIG_PATH, 'utf8')
  const parsed = JSON.parse(raw) as {
    llm: LLMConfig
    quiverPath: string
    wikiPath: string
    externalPath: string
    port?: number
  }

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
