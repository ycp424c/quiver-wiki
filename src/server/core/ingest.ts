import { createHash } from 'node:crypto'
import type { LLMProvider, LLMStreamChunk, Message } from '../llm/types'
import type { QuiverNote } from '../sources/quiver'
import { SourcesState } from '../sources-state'
import { WikiSearch } from './search'
import { type IndexSection, WikiStore } from './wiki-store'

interface IngestApplyResponse {
  pages: Array<{
    path: string
    action: 'create' | 'update'
    content: string
  }>
  summary: string
}

interface IngestPagePlan {
  path: string
  action: 'create' | 'update' | 'no-change'
  title: string
  summary: string
  reason: string
}

interface IngestPlanResponse {
  pagePlans: IngestPagePlan[]
  indexSections?: IndexSection[]
  contradictionsDetected?: string[]
  summary: string
}

export interface IngestResult {
  noteUuid: string
  noteTitle: string
  pagesAffected: string[]
  pagesCreated: string[]
  pagesUpdated: string[]
  contradictionsDetected: string[]
  summary: string
}

type IngestProgressEmitter = (message: string) => void

const NOOP_PROGRESS_EMITTER: IngestProgressEmitter = () => {}

const DEFAULT_CONTEXT_WINDOW_TOKENS = 128_000
const MIN_CONTEXT_WINDOW_TOKENS = 2_048
const MAX_CONTEXT_WINDOW_TOKENS = 2_000_000
const TOKEN_TO_CHAR_RATIO = 3.5
const INPUT_BUDGET_RATIO = 0.68
const MAX_APPLY_BATCH_PAGES = 3
const DEFAULT_APPLY_BATCH_CONCURRENCY = 3
const DEFAULT_FIRST_TOKEN_TIMEOUT_MS = 20_000
const DEFAULT_IDLE_TOKEN_TIMEOUT_MS = 30_000
const DEFAULT_PLANNING_HARD_TIMEOUT_MS = 120_000
const DEFAULT_APPLY_HARD_TIMEOUT_MS = 180_000
const MIN_ADAPTIVE_HARD_TIMEOUT_MS = 60_000
const MAX_ADAPTIVE_HARD_TIMEOUT_MS = 600_000
const ADAPTIVE_TIMEOUT_MULTIPLIER = 1.8
const LLM_LATENCY_SAMPLE_LIMIT = 120
const LLM_LATENCY_STATS_ARTIFACT = 'runtime/ingest-llm-latency.json'
const APPLY_JSON_RETRY_LIMIT = 2
const PLANNING_JSON_RETRY_LIMIT = 2
const MIN_PLANNING_OUTPUT_TOKENS = 5_120
const MAX_PLANNING_OUTPUT_TOKENS = 16_000
const MIN_APPLY_OUTPUT_TOKENS = 8_192
const MAX_APPLY_OUTPUT_TOKENS = 32_000
const MAX_DYNAMIC_OUTPUT_TOKENS = 65_536
const PROMPT_CHARS_PER_TOKEN_ESTIMATE = 2
const RESPONSE_CHARS_PER_TOKEN_ESTIMATE = 1
const MIN_OUTPUT_HEADROOM_TOKENS = 2_048
const OUTPUT_HEADROOM_RATIO = 0.08

type LlmStageKey = 'planning' | 'apply'

interface IngestLlmTimeoutConfig {
  firstTokenMs: number
  idleTokenMs: number
  planningHardMs: number
  applyHardMs: number
}

interface IngestLlmStageLatencyStats {
  count: number
  p95Ms: number
  samplesMs: number[]
  lastMs: number
}

interface IngestLlmLatencyStats {
  version: 1
  updatedAt: string
  stages: Record<LlmStageKey, IngestLlmStageLatencyStats>
}

interface IngestContextPlanningLimits {
  maxPageListChars: number
  maxIndexChars: number
  maxRecentLogsChars: number
  maxRelatedPerPageChars: number
  maxRelatedTotalChars: number
  maxNoteChars: number
}

interface IngestContextApplyLimits {
  maxPlanChars: number
  maxContextPerPageChars: number
  maxContextTotalChars: number
  maxNoteChars: number
}

interface IngestContextLimits {
  contextWindowTokens: number
  inputBudgetChars: number
  planningOutputMaxTokens: number
  applyOutputMaxTokens: number
  planning: IngestContextPlanningLimits
  apply: IngestContextApplyLimits
}

interface TruncatedText {
  text: string
  truncated: boolean
  originalLength: number
}

interface BoundedLinesResult {
  text: string
  included: number
  omitted: number
}

interface BoundedSectionsResult {
  text: string
  included: number
  omitted: number
  truncatedSections: number
}

function createAbortError(stage: string): Error {
  const error = new Error(`[${stage}] 任务已中断`)
  error.name = 'TaskCancelledError'
  return error
}

function throwIfAborted(signal: AbortSignal | undefined, stage: string): void {
  if (signal?.aborted) {
    throw createAbortError(stage)
  }
}

function formatDuration(durationMs: number): string {
  if (durationMs < 1000) {
    return `${durationMs}ms`
  }
  if (durationMs < 60_000) {
    return `${(durationMs / 1000).toFixed(1)}s`
  }
  const minutes = Math.floor(durationMs / 60_000)
  const seconds = Math.round((durationMs % 60_000) / 1000)
  return `${minutes}m${seconds}s`
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function normalizeContextWindowTokens(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) {
    return DEFAULT_CONTEXT_WINDOW_TOKENS
  }
  return clampNumber(Math.trunc(parsed), MIN_CONTEXT_WINDOW_TOKENS, MAX_CONTEXT_WINDOW_TOKENS)
}

function computeIngestContextLimits(contextWindowTokens: number | undefined): IngestContextLimits {
  const tokens = normalizeContextWindowTokens(contextWindowTokens)
  const inputBudgetChars = Math.max(
    12_000,
    Math.trunc(tokens * TOKEN_TO_CHAR_RATIO * INPUT_BUDGET_RATIO),
  )

  const planningRelatedTotal = clampNumber(Math.trunc(inputBudgetChars * 0.24), 5_000, 80_000)
  const applyContextTotal = clampNumber(Math.trunc(inputBudgetChars * 0.30), 7_000, 120_000)

  return {
    contextWindowTokens: tokens,
    inputBudgetChars,
    planningOutputMaxTokens: clampNumber(
      Math.trunc(tokens * 0.04),
      MIN_PLANNING_OUTPUT_TOKENS,
      MAX_PLANNING_OUTPUT_TOKENS,
    ),
    applyOutputMaxTokens: clampNumber(
      Math.trunc(tokens * 0.08),
      MIN_APPLY_OUTPUT_TOKENS,
      MAX_APPLY_OUTPUT_TOKENS,
    ),
    planning: {
      maxPageListChars: clampNumber(Math.trunc(inputBudgetChars * 0.10), 2_000, 24_000),
      maxIndexChars: clampNumber(Math.trunc(inputBudgetChars * 0.14), 3_000, 40_000),
      maxRecentLogsChars: clampNumber(Math.trunc(inputBudgetChars * 0.07), 1_500, 16_000),
      maxRelatedPerPageChars: clampNumber(Math.trunc(planningRelatedTotal / 4), 1_400, 16_000),
      maxRelatedTotalChars: planningRelatedTotal,
      maxNoteChars: clampNumber(Math.trunc(inputBudgetChars * 0.16), 3_000, 32_000),
    },
    apply: {
      maxPlanChars: clampNumber(Math.trunc(inputBudgetChars * 0.10), 2_500, 24_000),
      maxContextPerPageChars: clampNumber(Math.trunc(applyContextTotal / 3), 2_200, 20_000),
      maxContextTotalChars: applyContextTotal,
      maxNoteChars: clampNumber(Math.trunc(inputBudgetChars * 0.18), 3_000, 36_000),
    },
  }
}

function chunkBySize<T>(items: T[], size: number): T[][] {
  if (size <= 0) {
    return [items]
  }
  const result: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size))
  }
  return result
}

function splitInHalf<T>(items: T[]): T[][] {
  if (items.length <= 1) {
    return [items]
  }
  const middle = Math.ceil(items.length / 2)
  return [items.slice(0, middle), items.slice(middle)].filter((batch) => batch.length > 0)
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return []
  }

  const normalizedConcurrency = Math.max(1, Math.trunc(concurrency))
  const maxWorkers = Math.min(normalizedConcurrency, items.length)
  const results = new Array<R>(items.length)
  let cursor = 0

  const runWorker = async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) {
        return
      }
      results[index] = await worker(items[index], index)
    }
  }

  await Promise.all(Array.from({ length: maxWorkers }, () => runWorker()))
  return results
}

function isTruncatedJsonError(error: unknown): boolean {
  const text = String(error)
  return (
    text.includes('LLM 返回 JSON 解析失败') &&
    (text.includes('Unterminated string in JSON') || text.includes('Unexpected end of JSON input'))
  )
}

function isLlmTimeoutError(error: unknown): boolean {
  return String(error).includes('LLM 超时')
}

function isEmptyLlmResponseError(error: unknown): boolean {
  return String(error).includes('LLM 返回空响应')
}

function isRetriableLlmError(error: unknown): boolean {
  return (
    isTruncatedJsonError(error) ||
    isLlmTimeoutError(error) ||
    isEmptyLlmResponseError(error)
  )
}

function createLlmTimeoutError(stage: string, timeoutMs: number): Error {
  return new Error(`[${stage}] LLM 超时（>${timeoutMs}ms）`)
}

function createEmptyLlmResponseError(stage: string): Error {
  return new Error(`[${stage}] LLM 返回空响应`)
}

function createDefaultStageLatencyStats(): IngestLlmStageLatencyStats {
  return {
    count: 0,
    p95Ms: 0,
    samplesMs: [],
    lastMs: 0,
  }
}

function createDefaultLlmLatencyStats(): IngestLlmLatencyStats {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    stages: {
      planning: createDefaultStageLatencyStats(),
      apply: createDefaultStageLatencyStats(),
    },
  }
}

function toFiniteNumber(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) {
    return null
  }
  return parsed
}

function normalizeStageLatencyStats(value: unknown): IngestLlmStageLatencyStats {
  if (!value || typeof value !== 'object') {
    return createDefaultStageLatencyStats()
  }
  const record = value as {
    count?: unknown
    p95Ms?: unknown
    samplesMs?: unknown
    lastMs?: unknown
  }
  const samplesMs = Array.isArray(record.samplesMs)
    ? record.samplesMs
        .map((sample) => toFiniteNumber(sample))
        .filter((sample): sample is number => sample !== null && sample >= 0)
    : []
  return {
    count: Math.max(0, Math.trunc(toFiniteNumber(record.count) ?? 0)),
    p95Ms: Math.max(0, Math.trunc(toFiniteNumber(record.p95Ms) ?? 0)),
    lastMs: Math.max(0, Math.trunc(toFiniteNumber(record.lastMs) ?? 0)),
    samplesMs: samplesMs.slice(-LLM_LATENCY_SAMPLE_LIMIT),
  }
}

function normalizeLlmLatencyStats(value: unknown): IngestLlmLatencyStats {
  if (!value || typeof value !== 'object') {
    return createDefaultLlmLatencyStats()
  }
  const record = value as {
    version?: unknown
    updatedAt?: unknown
    stages?: unknown
  }
  const stages = (record.stages ?? {}) as Record<string, unknown>
  return {
    version: 1,
    updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : new Date().toISOString(),
    stages: {
      planning: normalizeStageLatencyStats(stages.planning),
      apply: normalizeStageLatencyStats(stages.apply),
    },
  }
}

function computeP95(samplesMs: number[]): number {
  if (samplesMs.length === 0) {
    return 0
  }
  const sorted = [...samplesMs].sort((left, right) => left - right)
  const index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1)
  return Math.max(0, Math.trunc(sorted[index] ?? 0))
}

function truncateMiddle(text: string, maxChars: number): TruncatedText {
  if (maxChars <= 0) {
    return {
      text: '[TRUNCATED]',
      truncated: true,
      originalLength: text.length,
    }
  }

  if (text.length <= maxChars) {
    return {
      text,
      truncated: false,
      originalLength: text.length,
    }
  }

  if (maxChars <= 24) {
    return {
      text: `${text.slice(0, Math.max(0, maxChars - 12))}...[TRUNCATED]`,
      truncated: true,
      originalLength: text.length,
    }
  }

  const marker = '\n...[TRUNCATED]...\n'
  const available = maxChars - marker.length
  const headChars = Math.ceil(available / 2)
  const tailChars = Math.floor(available / 2)
  return {
    text: `${text.slice(0, headChars)}${marker}${text.slice(text.length - tailChars)}`,
    truncated: true,
    originalLength: text.length,
  }
}

function joinLinesWithinBudget(lines: string[], maxChars: number): BoundedLinesResult {
  if (lines.length === 0) {
    return {
      text: '',
      included: 0,
      omitted: 0,
    }
  }

  let total = 0
  const includedLines: string[] = []
  for (const line of lines) {
    const lineWithBreak = `${line}\n`
    if (includedLines.length > 0 && total + lineWithBreak.length > maxChars) {
      break
    }
    if (includedLines.length === 0 && lineWithBreak.length > maxChars) {
      includedLines.push(truncateMiddle(line, Math.max(32, maxChars - 1)).text)
      total = includedLines[0].length + 1
      break
    }
    includedLines.push(line)
    total += lineWithBreak.length
  }

  const omitted = lines.length - includedLines.length
  const suffix = omitted > 0 ? `\n... 其余 ${omitted} 行因上下文预算省略` : ''
  return {
    text: `${includedLines.join('\n')}${suffix}`.trim(),
    included: includedLines.length,
    omitted,
  }
}

function buildBoundedSections(
  sections: Array<{ path: string; content: string }>,
  maxPerSectionChars: number,
  maxTotalChars: number,
): BoundedSectionsResult {
  if (sections.length === 0) {
    return {
      text: '',
      included: 0,
      omitted: 0,
      truncatedSections: 0,
    }
  }

  let usedChars = 0
  const renderedSections: string[] = []
  let truncatedSections = 0
  for (const section of sections) {
    const truncated = truncateMiddle(section.content, maxPerSectionChars)
    if (truncated.truncated) {
      truncatedSections += 1
    }
    const rendered = `--- ${section.path} ---\n${truncated.text}`
    const candidateLength = (renderedSections.length > 0 ? 2 : 0) + rendered.length
    if (renderedSections.length > 0 && usedChars + candidateLength > maxTotalChars) {
      break
    }
    if (renderedSections.length === 0 && rendered.length > maxTotalChars) {
      const forced = truncateMiddle(rendered, Math.max(64, maxTotalChars)).text
      renderedSections.push(forced)
      usedChars = forced.length
      break
    }
    renderedSections.push(rendered)
    usedChars += candidateLength
  }

  const omitted = sections.length - renderedSections.length
  const suffix = omitted > 0 ? `\n\n... 其余 ${omitted} 个页面因上下文预算省略` : ''
  return {
    text: `${renderedSections.join('\n\n')}${suffix}`.trim(),
    included: renderedSections.length,
    omitted,
    truncatedSections,
  }
}

async function withHeartbeat<T>(options: {
  stage: string
  emit: IngestProgressEmitter
  heartbeatMessage: string
  task: () => Promise<T>
  intervalMs?: number
  signal?: AbortSignal
}): Promise<T> {
  const startedAt = Date.now()
  const intervalMs = options.intervalMs ?? 10_000
  throwIfAborted(options.signal, options.stage)
  const timer = setInterval(() => {
    options.emit(
      `[ingest/${options.stage}] ${options.heartbeatMessage}（已耗时 ${formatDuration(Date.now() - startedAt)}）`,
    )
  }, intervalMs)
  let abortListener: (() => void) | null = null

  try {
    const taskPromise = options.task()
    if (!options.signal) {
      return await taskPromise
    }

    const abortPromise = new Promise<never>((_resolve, reject) => {
      abortListener = () => reject(createAbortError(options.stage))
      options.signal?.addEventListener('abort', abortListener, { once: true })
    })

    return await Promise.race([taskPromise, abortPromise])
  } finally {
    if (options.signal && abortListener) {
      options.signal.removeEventListener('abort', abortListener)
    }
    clearInterval(timer)
  }
}

function parseJsonResponse<T>(rawResponse: string, stage: string): T {
  let json = rawResponse.trim()
  if (json.startsWith('```')) {
    json = json.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '')
  }
  try {
    return JSON.parse(json) as T
  } catch (error) {
    const preview = json.replace(/\s+/g, ' ').slice(0, 240)
    throw new Error(`[${stage}] LLM 返回 JSON 解析失败: ${String(error)} | 响应预览: ${preview}`)
  }
}

function estimatePromptTokens(messages: Message[]): number {
  const totalChars = messages.reduce((sum, message) => sum + message.content.length + 32, 0)
  return Math.max(1, Math.ceil(totalChars / PROMPT_CHARS_PER_TOKEN_ESTIMATE))
}

function estimateApplyResponseChars(
  batchPlan: IngestPagePlan[],
  fullContextPages: Array<{ path: string; content: string }>,
  noteChars: number,
): number {
  let estimatedChars = 256

  for (const [index, page] of batchPlan.entries()) {
    const currentChars = fullContextPages[index]?.content.length ?? 0
    const pageChars =
      page.action === 'update'
        ? Math.max(currentChars + 1_024, noteChars + 2_048)
        : Math.max(2_500, noteChars + 2_048)
    estimatedChars += pageChars + 256
  }

  return estimatedChars
}

function computeRequestedOutputMaxTokens(options: {
  stage: LlmStageKey
  messages: Message[]
  limits: IngestContextLimits
  estimatedResponseChars?: number
}): number {
  const baseMaxTokens =
    options.stage === 'planning'
      ? options.limits.planningOutputMaxTokens
      : options.limits.applyOutputMaxTokens

  const promptTokens = estimatePromptTokens(options.messages)
  const headroomTokens = Math.max(
    MIN_OUTPUT_HEADROOM_TOKENS,
    Math.trunc(options.limits.contextWindowTokens * OUTPUT_HEADROOM_RATIO),
  )
  const remainingContextTokens = Math.max(
    baseMaxTokens,
    options.limits.contextWindowTokens - promptTokens - headroomTokens,
  )
  const desiredTokens = options.estimatedResponseChars
    ? Math.max(
        baseMaxTokens,
        Math.ceil(options.estimatedResponseChars / RESPONSE_CHARS_PER_TOKEN_ESTIMATE),
      )
    : baseMaxTokens
  const maxAllowedTokens = Math.max(
    baseMaxTokens,
    Math.min(MAX_DYNAMIC_OUTPUT_TOKENS, remainingContextTokens),
  )

  return clampNumber(desiredTokens, baseMaxTokens, maxAllowedTokens)
}

export class IngestPipeline {
  private readonly contextLimits: IngestContextLimits
  private readonly llmTimeouts: IngestLlmTimeoutConfig
  private llmLatencyStatsCache: IngestLlmLatencyStats | null = null
  private llmLatencyStatsLoaded = false
  private llmLatencyStatsWriteQueue: Promise<void> = Promise.resolve()

  constructor(
    private readonly store: WikiStore,
    private readonly search: WikiSearch,
    private readonly state: SourcesState,
    private readonly llm: LLMProvider,
    private readonly schema: string,
    options?: {
      contextWindowTokens?: number
      llmRequestTimeoutMs?: number
      llmTimeouts?: Partial<IngestLlmTimeoutConfig>
    },
  ) {
    this.contextLimits = computeIngestContextLimits(options?.contextWindowTokens)
    const legacyTimeoutMs = Math.max(
      5_000,
      Math.trunc(options?.llmRequestTimeoutMs ?? DEFAULT_PLANNING_HARD_TIMEOUT_MS),
    )
    this.llmTimeouts = {
      firstTokenMs: Math.max(
        10,
        Math.trunc(options?.llmTimeouts?.firstTokenMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT_MS),
      ),
      idleTokenMs: Math.max(
        10,
        Math.trunc(options?.llmTimeouts?.idleTokenMs ?? DEFAULT_IDLE_TOKEN_TIMEOUT_MS),
      ),
      planningHardMs: Math.max(
        100,
        Math.trunc(options?.llmTimeouts?.planningHardMs ?? legacyTimeoutMs ?? DEFAULT_PLANNING_HARD_TIMEOUT_MS),
      ),
      applyHardMs: Math.max(
        100,
        Math.trunc(options?.llmTimeouts?.applyHardMs ?? legacyTimeoutMs ?? DEFAULT_APPLY_HARD_TIMEOUT_MS),
      ),
    }
  }

  private async loadLlmLatencyStats(): Promise<IngestLlmLatencyStats> {
    if (this.llmLatencyStatsLoaded && this.llmLatencyStatsCache) {
      return this.llmLatencyStatsCache
    }

    try {
      const raw = await this.store.readArtifact(LLM_LATENCY_STATS_ARTIFACT)
      this.llmLatencyStatsCache = raw
        ? normalizeLlmLatencyStats(JSON.parse(raw))
        : createDefaultLlmLatencyStats()
    } catch {
      this.llmLatencyStatsCache = createDefaultLlmLatencyStats()
    }
    this.llmLatencyStatsLoaded = true
    return this.llmLatencyStatsCache
  }

  private async writeLlmLatencyStats(): Promise<void> {
    if (!this.llmLatencyStatsCache) {
      return
    }
    await this.store.writeArtifact(
      LLM_LATENCY_STATS_ARTIFACT,
      `${JSON.stringify(this.llmLatencyStatsCache, null, 2)}\n`,
    )
  }

  private async enqueueLlmLatencyStatsUpdate(
    updater: (stats: IngestLlmLatencyStats) => void,
  ): Promise<void> {
    const task = async () => {
      const stats = await this.loadLlmLatencyStats()
      updater(stats)
      stats.updatedAt = new Date().toISOString()
      await this.writeLlmLatencyStats()
    }
    this.llmLatencyStatsWriteQueue = this.llmLatencyStatsWriteQueue.then(task, task)
    await this.llmLatencyStatsWriteQueue
  }

  private async recordLlmLatency(stage: LlmStageKey, durationMs: number): Promise<void> {
    const normalizedDuration = Math.max(1, Math.trunc(durationMs))
    await this.enqueueLlmLatencyStatsUpdate((stats) => {
      const stageStats = stats.stages[stage]
      stageStats.count += 1
      stageStats.lastMs = normalizedDuration
      stageStats.samplesMs = [...stageStats.samplesMs, normalizedDuration].slice(-LLM_LATENCY_SAMPLE_LIMIT)
      stageStats.p95Ms = computeP95(stageStats.samplesMs)
    })
  }

  private async getHardTimeoutMs(stage: LlmStageKey): Promise<number> {
    const stats = await this.loadLlmLatencyStats()
    const p95Ms = stats.stages[stage].p95Ms
    if (p95Ms > 0) {
      return clampNumber(
        Math.trunc(p95Ms * ADAPTIVE_TIMEOUT_MULTIPLIER),
        MIN_ADAPTIVE_HARD_TIMEOUT_MS,
        MAX_ADAPTIVE_HARD_TIMEOUT_MS,
      )
    }

    return stage === 'planning'
      ? this.llmTimeouts.planningHardMs
      : this.llmTimeouts.applyHardMs
  }

  private async callLlmWithAdaptiveTimeout(options: {
    stage: LlmStageKey
    stageLabel: string
    messages: Message[]
    maxTokens: number
    signal?: AbortSignal
    responseFormat?: 'json_object'
  }): Promise<string> {
    throwIfAborted(options.signal, options.stageLabel)

    const startedAt = Date.now()
    const hardTimeoutMs = await this.getHardTimeoutMs(options.stage)
    const requestAbortController = new AbortController()
    let parentAbortListener: (() => void) | null = null
    if (options.signal) {
      parentAbortListener = () => requestAbortController.abort(options.signal?.reason)
      options.signal.addEventListener('abort', parentAbortListener, { once: true })
    }

    let hardTimeoutId: NodeJS.Timeout | null = null
    let firstTokenTimeoutId: NodeJS.Timeout | null = null
    let idleTimeoutId: NodeJS.Timeout | null = null

    const clearTimers = () => {
      if (hardTimeoutId) {
        clearTimeout(hardTimeoutId)
        hardTimeoutId = null
      }
      if (firstTokenTimeoutId) {
        clearTimeout(firstTokenTimeoutId)
        firstTokenTimeoutId = null
      }
      if (idleTimeoutId) {
        clearTimeout(idleTimeoutId)
        idleTimeoutId = null
      }
    }

    const abortWith = (error: Error) => {
      if (!requestAbortController.signal.aborted) {
        requestAbortController.abort(error)
      }
    }

    const resolveAbortError = (): Error => {
      if (options.signal?.aborted) {
        return createAbortError(options.stageLabel)
      }
      if (requestAbortController.signal.reason instanceof Error) {
        return requestAbortController.signal.reason
      }
      return new Error(`[${options.stageLabel}] LLM 请求被中断`)
    }

    const resetIdleTimer = () => {
      if (idleTimeoutId) {
        clearTimeout(idleTimeoutId)
      }
      idleTimeoutId = setTimeout(() => {
        abortWith(createLlmTimeoutError(`${options.stageLabel} idle-token`, this.llmTimeouts.idleTokenMs))
      }, this.llmTimeouts.idleTokenMs)
    }

    const normalizeStreamChunk = (
      chunk: string | LLMStreamChunk,
    ): { content: string; hasActivity: boolean } => {
      if (typeof chunk === 'string') {
        const content = chunk
        return {
          content,
          hasActivity: content.length > 0,
        }
      }

      const content = typeof chunk.content === 'string' ? chunk.content : ''
      const reasoning = typeof chunk.reasoning === 'string' ? chunk.reasoning : ''
      return {
        content,
        hasActivity: content.length > 0 || reasoning.length > 0,
      }
    }

    hardTimeoutId = setTimeout(() => {
      abortWith(createLlmTimeoutError(`${options.stageLabel} hard`, hardTimeoutMs))
    }, hardTimeoutMs)

    try {
      let raw = ''
      let usedStream = false
      if (typeof this.llm.streamChat === 'function') {
        usedStream = true
        firstTokenTimeoutId = setTimeout(() => {
          abortWith(createLlmTimeoutError(`${options.stageLabel} first-token`, this.llmTimeouts.firstTokenMs))
        }, this.llmTimeouts.firstTokenMs)

        let hasToken = false
        try {
          const stream = this.llm.streamChat(options.messages, {
            signal: requestAbortController.signal,
            maxTokens: options.maxTokens,
            responseFormat: options.responseFormat,
          })
          for await (const chunk of stream) {
            const normalized = normalizeStreamChunk(chunk)
            if (normalized.hasActivity && !hasToken) {
              hasToken = true
              if (firstTokenTimeoutId) {
                clearTimeout(firstTokenTimeoutId)
                firstTokenTimeoutId = null
              }
            }
            if (normalized.hasActivity) {
              resetIdleTimer()
            }
            raw += normalized.content
          }
        } catch (error) {
          if (requestAbortController.signal.aborted) {
            throw resolveAbortError()
          }
          throw error
        }
      } else {
        try {
          raw = await this.llm.chat(options.messages, {
            signal: requestAbortController.signal,
            maxTokens: options.maxTokens,
            responseFormat: options.responseFormat,
          })
        } catch (error) {
          if (requestAbortController.signal.aborted) {
            throw resolveAbortError()
          }
          throw error
        }
      }

      if (firstTokenTimeoutId) {
        clearTimeout(firstTokenTimeoutId)
        firstTokenTimeoutId = null
      }
      if (idleTimeoutId) {
        clearTimeout(idleTimeoutId)
        idleTimeoutId = null
      }

      if (usedStream && raw.trim().length === 0) {
        try {
          raw = await this.llm.chat(options.messages, {
            signal: requestAbortController.signal,
            maxTokens: options.maxTokens,
            responseFormat: options.responseFormat,
          })
        } catch (error) {
          if (requestAbortController.signal.aborted) {
            throw resolveAbortError()
          }
          throw error
        }
      }

      if (raw.trim().length === 0) {
        throw createEmptyLlmResponseError(options.stageLabel)
      }

      await this.recordLlmLatency(options.stage, Date.now() - startedAt)
      return raw
    } finally {
      clearTimers()
      if (options.signal && parentAbortListener) {
        options.signal.removeEventListener('abort', parentAbortListener)
      }
    }
  }

  async ingestNote(
    note: QuiverNote,
    emitProgress: IngestProgressEmitter = NOOP_PROGRESS_EMITTER,
    options?: { signal?: AbortSignal },
  ): Promise<IngestResult> {
    const signal = options?.signal
    const ingestStartedAt = Date.now()
    const emit = (stage: string, message: string) => emitProgress(`[ingest/${stage}] ${message}`)
    const limits = this.contextLimits

    throwIfAborted(signal, 'start')
    emit('start', `开始处理笔记 title="${note.title}" uuid=${note.uuid}`)
    emit(
      'start',
      `contextWindowTokens=${limits.contextWindowTokens} inputBudgetChars≈${limits.inputBudgetChars} planningOutputMaxTokens=${limits.planningOutputMaxTokens} applyOutputMaxTokens=${limits.applyOutputMaxTokens} firstTokenMs=${this.llmTimeouts.firstTokenMs} idleTokenMs=${this.llmTimeouts.idleTokenMs} planningHardMs=${this.llmTimeouts.planningHardMs} applyHardMs=${this.llmTimeouts.applyHardMs}`,
    )

    const contextStartedAt = Date.now()
    emit('context', '读取现有 Wiki 页面、index 和最近日志...')
    const [existingPages, existingIndexMaybe, recentLogEntries] = await Promise.all([
      this.store.readAllPages(),
      this.store.readIndex(),
      this.store.readRecentLogEntries(8),
    ])
    const existingIndex = existingIndexMaybe ?? ''
    emit(
      'context',
      `读取完成 pages=${existingPages.length} recentLogs=${recentLogEntries.length} indexChars=${existingIndex.length} 耗时=${formatDuration(Date.now() - contextStartedAt)}`,
    )

    const relatedStartedAt = Date.now()
    const relatedResults = this.search.query(`${note.title} ${note.content.slice(0, 120)}`, 5)
    emit('search', `检索相关页面候选 ${relatedResults.length} 条，加载全文...`)
    const relatedPages = await Promise.all(
      relatedResults.map(async (result) => {
        const content = await this.store.readPage(result.path)
        return content
          ? {
              path: result.path,
              content,
            }
          : null
      }),
    )
    const relatedAvailablePages = relatedPages.filter((page): page is { path: string; content: string } => Boolean(page))
    const relatedContentBlock = buildBoundedSections(
      relatedAvailablePages,
      limits.planning.maxRelatedPerPageChars,
      limits.planning.maxRelatedTotalChars,
    )
    const relatedContentCount = relatedAvailablePages.length
    emit(
      'search',
      `相关页面加载完成 usable=${relatedContentCount}/${relatedResults.length} included=${relatedContentBlock.included} omitted=${relatedContentBlock.omitted} truncated=${relatedContentBlock.truncatedSections} 耗时=${formatDuration(Date.now() - relatedStartedAt)}`,
    )

    const pageListBlock = joinLinesWithinBudget(
      existingPages.map((page) => `- ${page.path}`),
      limits.planning.maxPageListChars,
    )
    const indexBlock = truncateMiddle(existingIndex, limits.planning.maxIndexChars)
    const recentLogBlock = joinLinesWithinBudget(
      recentLogEntries.map(
        (entry) => `- [${entry.timestamp}] ${entry.type} | ${entry.subject} :: ${entry.details.join(' ; ')}`,
      ),
      limits.planning.maxRecentLogsChars,
    )
    const planningNoteContent = truncateMiddle(note.content, limits.planning.maxNoteChars)
    emit(
      'context',
      `planning 上下文预算 pages=${pageListBlock.included}/${existingPages.length} indexChars=${indexBlock.text.length}/${indexBlock.originalLength} logs=${recentLogBlock.included}/${recentLogEntries.length} related=${relatedContentBlock.included}/${relatedAvailablePages.length} noteChars=${planningNoteContent.text.length}/${planningNoteContent.originalLength}`,
    )

    const planningMessages: Message[] = [
      {
        role: 'system',
        content: [
          this.schema,
          '你是一个知识库维护助手。现在只做 ingest planning，不要直接改写页面内容。',
          '注意：部分上下文可能因预算被截断或省略，标记为 [TRUNCATED] 或“因上下文预算省略”。',
          `当前页面（仅展示预算内部分）：\n${pageListBlock.text}`,
          `当前 index.md（可能截断）：\n${indexBlock.text}`,
          recentLogEntries.length > 0
            ? `最近日志（仅展示预算内部分）：\n${recentLogBlock.text}`
            : '',
          relatedContentBlock.included > 0
            ? `相关页面内容（预算内）：\n${relatedContentBlock.text}`
            : '',
          '你必须只返回 JSON：{"pagePlans":[{"path":"topics/x.md","action":"create|update|no-change","title":"页面标题","summary":"页面摘要","reason":"原因"}],"indexSections":[{"title":"Topics","entries":[{"title":"标题","path":"路径","summary":"摘要"}]}],"contradictionsDetected":["可选的冲突描述"],"summary":"摘要"}',
        ]
          .filter(Boolean)
          .join('\n\n'),
      },
      {
        role: 'user',
        content: `标题: ${note.title}\n笔记本: ${note.notebook}\n标签: ${note.tags.join(', ')}\n内容:\n${planningNoteContent.text}`,
      },
    ]

    const planningStartedAt = Date.now()
    emit(
      'llm-plan',
      `调用 LLM planning，noteChars=${note.content.length} relatedContext=${relatedContentCount}`,
    )
    let plan: IngestPlanResponse | null = null
    for (let attempt = 1; attempt <= PLANNING_JSON_RETRY_LIMIT; attempt += 1) {
      let planningRaw = ''
      try {
        planningRaw = await withHeartbeat({
          stage: 'llm-plan',
          emit: emitProgress,
          heartbeatMessage: `LLM planning 仍在进行`,
          task: () =>
            this.callLlmWithAdaptiveTimeout({
              stage: 'planning',
              stageLabel: `llm-plan attempt-${attempt}`,
              messages: planningMessages,
              signal,
              maxTokens: limits.planningOutputMaxTokens,
              responseFormat: 'json_object',
            }),
          signal,
        })
      } catch (error) {
        if (attempt < PLANNING_JSON_RETRY_LIMIT && isRetriableLlmError(error)) {
          emit('llm-plan', `调用异常（${String(error)}），准备重试...`)
          continue
        }
        throw error
      }
      throwIfAborted(signal, 'llm-plan')
      emit(
        'llm-plan',
        `收到 planning 响应 rawChars=${planningRaw.length}，开始解析 JSON（attempt ${attempt}/${PLANNING_JSON_RETRY_LIMIT}）...`,
      )
      try {
        if (planningRaw.trim().length === 0) {
          throw createEmptyLlmResponseError('llm-plan')
        }
        plan = parseJsonResponse<IngestPlanResponse>(planningRaw, 'llm-plan')
        break
      } catch (error) {
        if (attempt < PLANNING_JSON_RETRY_LIMIT && isRetriableLlmError(error)) {
          emit('llm-plan', `响应异常（${String(error)}），准备重试...`)
          continue
        }
        throw error
      }
    }
    if (!plan) {
      throw new Error('[llm-plan] planning 执行失败，未返回可解析的 JSON')
    }
    const plannedUpdates = plan.pagePlans.filter((page) => page.action === 'create' || page.action === 'update')
    const noChangeCount = plan.pagePlans.length - plannedUpdates.length
    emit(
      'llm-plan',
      `planning 解析完成 totalPlans=${plan.pagePlans.length} updateOrCreate=${plannedUpdates.length} noChange=${noChangeCount} contradictions=${plan.contradictionsDetected?.length ?? 0} 耗时=${formatDuration(Date.now() - planningStartedAt)}`,
    )

    let applyResponse: IngestApplyResponse = { pages: [], summary: plan.summary }
    if (plannedUpdates.length > 0) {
      const applyStartedAt = Date.now()
      const batches = chunkBySize(plannedUpdates, MAX_APPLY_BATCH_PAGES)
      const applyBatchConcurrency = Math.min(DEFAULT_APPLY_BATCH_CONCURRENCY, batches.length)
      emit(
        'llm-apply',
        `准备 apply 上下文，目标页面 ${plannedUpdates.length} 个，按 ${batches.length} 批执行（每批最多 ${MAX_APPLY_BATCH_PAGES} 页，并发 ${applyBatchConcurrency} 批）...`,
      )

      const applyNoteContent = truncateMiddle(note.content, limits.apply.maxNoteChars)

      const runApplyBatch = async (
        batchPlan: IngestPagePlan[],
        batchTag: string,
      ): Promise<IngestApplyResponse> => {
        throwIfAborted(signal, 'llm-apply')
        emit('llm-apply', `${batchTag} 准备上下文，目标页面 ${batchPlan.length} 个...`)
        const fullContextPages = await Promise.all(
          batchPlan.map(async (page) => {
            const currentContent = await this.store.readPage(page.path)
            return {
              path: page.path,
              content: page.action === 'update' ? (currentContent ?? '') : '<new page>',
            }
          }),
        )
        const applyContextBlock = buildBoundedSections(
          fullContextPages,
          limits.apply.maxContextPerPageChars,
          limits.apply.maxContextTotalChars,
        )
        const applyPlanBlock = truncateMiddle(
          JSON.stringify(batchPlan, null, 2),
          limits.apply.maxPlanChars,
        )
        emit(
          'llm-apply',
          `${batchTag} apply 上下文预算 planChars=${applyPlanBlock.text.length}/${applyPlanBlock.originalLength} contextPages=${applyContextBlock.included}/${fullContextPages.length} contextOmitted=${applyContextBlock.omitted} contextTruncated=${applyContextBlock.truncatedSections} noteChars=${applyNoteContent.text.length}/${applyNoteContent.originalLength}`,
        )

        const applyMessages: Message[] = [
          {
            role: 'system',
            content: [
              this.schema,
              '你正在执行 ingest apply。你会收到已经批准的页面更新计划和相关页面全文。',
              '注意：部分上下文可能因预算被截断或省略，标记为 [TRUNCATED] 或“因上下文预算省略”。',
              '内部链接必须使用规范 Wiki 内链，不要把 wiki:、/query?page=、/?page= 这类前端导航链接写入页面内容。',
              '只返回 JSON：{"pages":[{"path":"topics/x.md","action":"create|update","content":"完整页面内容"}],"summary":"摘要"}',
              '必须完整覆盖本批计划中的所有 path，每个 path 恰好返回一次。',
              '只能返回本批计划里的 path，不要返回其它页面。',
              `计划（可能截断）：\n${applyPlanBlock.text}`,
              `完整页面上下文（预算内）：\n${applyContextBlock.text}`,
            ].join('\n\n'),
          },
          {
            role: 'user',
            content: `请根据以下 source 合并更新：\n标题: ${note.title}\n笔记本: ${note.notebook}\n标签: ${note.tags.join(', ')}\n内容:\n${applyNoteContent.text}`,
          },
        ]
        const estimatedApplyResponseChars = estimateApplyResponseChars(
          batchPlan,
          fullContextPages,
          applyNoteContent.originalLength,
        )
        const applyMaxTokens = computeRequestedOutputMaxTokens({
          stage: 'apply',
          messages: applyMessages,
          limits,
          estimatedResponseChars: estimatedApplyResponseChars,
        })
        emit(
          'llm-apply',
          `${batchTag} apply 输出预算 estimatedChars=${estimatedApplyResponseChars} requestedMaxTokens=${applyMaxTokens}`,
        )

        for (let attempt = 1; attempt <= APPLY_JSON_RETRY_LIMIT; attempt += 1) {
          throwIfAborted(signal, 'llm-apply')
          let applyRaw = ''
          try {
            applyRaw = await withHeartbeat({
              stage: 'llm-apply',
              emit: emitProgress,
              heartbeatMessage: `${batchTag} LLM apply 仍在进行`,
              task: () =>
                this.callLlmWithAdaptiveTimeout({
                  stage: 'apply',
                  stageLabel: `llm-apply ${batchTag} attempt-${attempt}`,
                  messages: applyMessages,
                  signal,
                  maxTokens: applyMaxTokens,
                  responseFormat: 'json_object',
                }),
              signal,
            })
          } catch (error) {
            if (attempt < APPLY_JSON_RETRY_LIMIT && isRetriableLlmError(error)) {
              emit(
                'llm-apply',
                `${batchTag} 调用异常（${String(error)}），准备重试...`,
              )
              continue
            }
            throw error
          }

          throwIfAborted(signal, 'llm-apply')
          emit(
            'llm-apply',
            `${batchTag} 收到 apply 响应 rawChars=${applyRaw.length}，开始解析 JSON（attempt ${attempt}/${APPLY_JSON_RETRY_LIMIT}）...`,
          )

          try {
            if (applyRaw.trim().length === 0) {
              throw createEmptyLlmResponseError(`llm-apply ${batchTag} attempt-${attempt}`)
            }

            const parsedBatchResponse = parseJsonResponse<IngestApplyResponse>(
              applyRaw,
              `llm-apply ${batchTag} attempt-${attempt}`,
            )

            const allowedPaths = new Set(batchPlan.map((item) => item.path))
            const acceptedPages = parsedBatchResponse.pages.filter((page) => {
              return allowedPaths.has(page.path)
            })
            const droppedPages = parsedBatchResponse.pages.length - acceptedPages.length
            if (droppedPages > 0) {
              emit('llm-apply', `${batchTag} 忽略 ${droppedPages} 个非本批 path 的页面输出`)
            }

            const returnedPaths = new Set(acceptedPages.map((page) => page.path))
            const missingPaths = batchPlan
              .map((page) => page.path)
              .filter((pagePath) => !returnedPaths.has(pagePath))

            if (missingPaths.length > 0) {
              if (batchPlan.length > 1) {
                const subBatches = splitInHalf(batchPlan)
                emit(
                  'llm-apply',
                  `${batchTag} apply 返回缺少 ${missingPaths.length} 个计划页面，拆分为 ${subBatches.length} 个更小批次重试...`,
                )
                const splitResults = await mapWithConcurrency(
                  subBatches,
                  1,
                  async (subBatch, subBatchIndex) =>
                    runApplyBatch(
                      subBatch,
                      `${batchTag} [split ${subBatchIndex + 1}/${subBatches.length}]`,
                    ),
                )
                return {
                  pages: splitResults.flatMap((result) => result.pages),
                  summary:
                    splitResults
                      .map((result) => result.summary)
                      .filter((summary) => Boolean(summary))
                      .join('；') || parsedBatchResponse.summary.trim(),
                }
              }
              throw new Error(
                `[llm-apply] ${batchTag} apply 返回缺少计划页面: ${missingPaths.join(', ')}`,
              )
            }

            emit(
              'llm-apply',
              `${batchTag} apply 解析完成 acceptedPages=${acceptedPages.length}/${parsedBatchResponse.pages.length}`,
            )
            return {
              pages: acceptedPages,
              summary: parsedBatchResponse.summary.trim(),
            }
          } catch (error) {
            if (batchPlan.length > 1 && isTruncatedJsonError(error)) {
              const subBatches = splitInHalf(batchPlan)
              emit(
                'llm-apply',
                `${batchTag} 检测到截断 JSON，拆分为 ${subBatches.length} 个更小批次继续 apply...`,
              )
              const splitResults = await mapWithConcurrency(
                subBatches,
                1,
                async (subBatch, subBatchIndex) =>
                  runApplyBatch(
                    subBatch,
                    `${batchTag} [split ${subBatchIndex + 1}/${subBatches.length}]`,
                  ),
              )
              return {
                pages: splitResults.flatMap((result) => result.pages),
                summary:
                  splitResults
                    .map((result) => result.summary)
                    .filter((summary) => Boolean(summary))
                    .join('；'),
              }
            }
            if (attempt < APPLY_JSON_RETRY_LIMIT && isRetriableLlmError(error)) {
              emit(
                'llm-apply',
                `${batchTag} 响应异常（${String(error)}），准备重试...`,
              )
              continue
            }
            throw error
          }
        }

        throw new Error(`[llm-apply] ${batchTag} apply 执行失败，未返回可解析的 JSON`)
      }

      const batchResults = await mapWithConcurrency(batches, applyBatchConcurrency, async (batchPlan, batchIndex) => {
        const batchTag = `[batch ${batchIndex + 1}/${batches.length}]`
        return runApplyBatch(batchPlan, batchTag)
      })

      const aggregatedPages = batchResults.flatMap((batch) => batch.pages)
      const batchSummaries = batchResults
        .map((batch) => batch.summary)
        .filter((summary) => Boolean(summary))

      applyResponse = {
        pages: aggregatedPages,
        summary: batchSummaries.join('；') || plan.summary,
      }
      emit(
        'llm-apply',
        `apply 全部批次完成 pages=${applyResponse.pages.length} 耗时=${formatDuration(Date.now() - applyStartedAt)}`,
      )
    } else {
      emit('llm-apply', 'planning 未要求 create/update，跳过 apply。')
    }

    const pagesAffected: string[] = []
    const pagesCreated: string[] = []
    const pagesUpdated: string[] = []

    const writeStartedAt = Date.now()
    emit('write', `开始写入阶段，候选页面 ${applyResponse.pages.length} 个`)
    for (const [index, page] of applyResponse.pages.entries()) {
      throwIfAborted(signal, 'write')
      const currentContent = await this.store.readPage(page.path)
      if (currentContent === page.content) {
        emit('write', `[${index + 1}/${applyResponse.pages.length}] ${page.path} 内容无变化，跳过`)
        continue
      }
      await this.store.writePage(page.path, page.content)
      pagesAffected.push(page.path)
      if (currentContent === null) {
        pagesCreated.push(page.path)
        emit('write', `[${index + 1}/${applyResponse.pages.length}] 已写入 ${page.path} (create)`)
      } else {
        pagesUpdated.push(page.path)
        emit('write', `[${index + 1}/${applyResponse.pages.length}] 已写入 ${page.path} (update)`)
      }
    }
    emit(
      'write',
      `写入阶段完成 affected=${pagesAffected.length} created=${pagesCreated.length} updated=${pagesUpdated.length} 耗时=${formatDuration(Date.now() - writeStartedAt)}`,
    )

    if (plan.indexSections && plan.indexSections.length > 0) {
      throwIfAborted(signal, 'index')
      emit('index', `根据 planning 输出重写 index，sections=${plan.indexSections.length}`)
      await this.store.rewriteIndex(plan.indexSections)
      emit('index', 'index 重写完成')
    } else if (pagesAffected.length > 0) {
      throwIfAborted(signal, 'index')
      emit('index', '未提供 indexSections，按现有页面自动同步 index...')
      await this.store.syncIndexFromPages()
      emit('index', 'index 自动同步完成')
    } else {
      emit('index', '本次无页面变化，跳过 index 更新')
    }

    emit('log', '写入结构化 ingest 日志到 log.md...')
    throwIfAborted(signal, 'log')
    await this.store.appendStructuredLog('ingest', note.title, [
      `source: ${note.uuid}`,
      `pages: ${pagesAffected.join(', ') || 'none'}`,
      `summary: ${applyResponse.summary}`,
    ])
    emit('log', '结构化日志写入完成')

    this.state.markIngested('quiver', note.uuid, {
      updatedAt: note.updatedAt,
      contentHash: createHash('sha256').update(note.content).digest('hex'),
    })
    emit('state', 'sources-state 内存标记已更新')

    const rebuildStartedAt = Date.now()
    throwIfAborted(signal, 'search')
    emit('search', '开始重建搜索索引...')
    const allPages = await this.store.readAllPages()
    this.search.rebuild(allPages)
    emit('search', `搜索索引重建完成 pages=${allPages.length} 耗时=${formatDuration(Date.now() - rebuildStartedAt)}`)
    emit('done', `笔记处理完成，总耗时=${formatDuration(Date.now() - ingestStartedAt)}`)

    return {
      noteUuid: note.uuid,
      noteTitle: note.title,
      pagesAffected,
      pagesCreated,
      pagesUpdated,
      contradictionsDetected: plan.contradictionsDetected ?? [],
      summary: applyResponse.summary,
    }
  }
}
