import type { StructuredLogEntry, WikiPage } from './wiki-store'

export interface ValidationIssue {
  code:
    | 'missing-required-file'
    | 'invalid-index-entry'
    | 'duplicate-index-entry'
    | 'index-target-missing'
    | 'invalid-log-format'
    | 'orphan'
    | 'missing-link'
    | 'link-format'
    | 'stale'
  message: string
  paths: string[]
}

export interface DeterministicLintIssue {
  type: 'orphan' | 'missing-link' | 'link-format' | 'stale'
  description: string
  pages: string[]
  confidence: number
  suggestedFix?: string
  suggestedFollowup?: string
}

export interface ValidateWikiOptions {
  logExists: boolean
  indexExists: boolean
  paths?: string[]
  strict?: boolean
}

export interface ValidateWikiReport {
  ok: boolean
  errors: ValidationIssue[]
  warnings: ValidationIssue[]
  checkedPaths: string[]
}

interface IndexEntry {
  title: string
  path: string
  summary: string
}

const LOG_HEADER_PATTERN = /^## \[(.+?)\] ([^|]+) \| (.+)$/

export function collectDeterministicLintIssues(
  pages: WikiPage[],
  index: string,
  recentLogs: StructuredLogEntry[],
): DeterministicLintIssue[] {
  const indexEntries = parseIndexEntries(index)
  const indexedPaths = new Set(indexEntries.map((entry) => entry.path))
  const orphanIssues = pages
    .filter((page) => !indexedPaths.has(page.path))
    .map<DeterministicLintIssue>((page) => ({
      type: 'orphan',
      description: `页面 ${page.path} 未被 index.md 引用`,
      pages: [page.path],
      confidence: 1,
    }))

  const existingPaths = new Set(pages.map((page) => page.path))
  const missingLinkIssues: DeterministicLintIssue[] = []
  const linkFormatIssues: DeterministicLintIssue[] = []
  for (const page of pages) {
    const malformedLinks = collectMalformedLinkIssues(page.path, page.content)
    linkFormatIssues.push(...malformedLinks)

    const links = Array.from(page.content.matchAll(/\[\[([^\]]+)\]\]/g)).map((match) => match[1])
    for (const link of links) {
      if (resolveWikiLink(link, existingPaths)) {
        continue
      }
      missingLinkIssues.push({
        type: 'missing-link',
        description: `页面 ${page.path} 引用了不存在的 Wiki 页面 [[${link}]]`,
        pages: [page.path],
        confidence: 1,
      })
    }
  }

  return [...orphanIssues, ...missingLinkIssues, ...linkFormatIssues, ...findStaleIssues(pages, recentLogs)]
}

export function validateWikiArtifacts(
  pages: WikiPage[],
  index: string,
  log: string,
  recentLogs: StructuredLogEntry[],
  options: ValidateWikiOptions,
): ValidateWikiReport {
  const hasPathFilter = Boolean(options.paths && options.paths.length > 0)
  const checkedPathSet = createCheckedPathSet(pages, options.paths)
  const checkedPaths = Array.from(checkedPathSet).sort()
  const indexEntries = parseIndexEntries(index)
  const errors: ValidationIssue[] = []
  const warnings: ValidationIssue[] = []

  if (!options.indexExists) {
    errors.push({
      code: 'missing-required-file',
      message: '缺少 index.md，无法校验页面收录状态',
      paths: ['index.md'],
    })
  }

  if (!options.logExists) {
    errors.push({
      code: 'missing-required-file',
      message: '缺少 log.md，无法校验 ingest 操作日志格式',
      paths: ['log.md'],
    })
  }

  errors.push(...collectIndexValidationIssues(indexEntries, pages, checkedPathSet, hasPathFilter))
  errors.push(...collectLogValidationIssues(log))

  const lintIssues = collectDeterministicLintIssues(pages, index, recentLogs).filter((issue) =>
    shouldIncludeIssue(issue.pages, checkedPathSet, hasPathFilter),
  )

  for (const issue of lintIssues) {
    const normalized = {
      code: issue.type,
      message: issue.description,
      paths: issue.pages,
    } satisfies ValidationIssue

    if (issue.type === 'stale' && !options.strict) {
      warnings.push(normalized)
    } else {
      errors.push(normalized)
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    checkedPaths,
  }
}

export function parseIndexEntries(index: string): IndexEntry[] {
  return index
    .split('\n')
    .map((line) => line.trim())
    .map((line) => line.match(/^- \[(.+?)\]\((.+?)\) — (.+)$/))
    .filter((match): match is RegExpMatchArray => match !== null)
    .map((match) => ({
      title: match[1].trim(),
      path: normalizeWikiPath(match[2]),
      summary: match[3].trim(),
    }))
}

export function normalizeWikiPath(pagePath: string): string {
  return pagePath.replace(/^\.?\//, '').replace(/^wiki\//, '')
}

export function collectLogValidationIssues(log: string): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const lines = log.split('\n')
  const headers = lines.filter((line) => line.startsWith('## '))
  for (const header of headers) {
    if (!LOG_HEADER_PATTERN.test(header.trim())) {
      issues.push({
        code: 'invalid-log-format',
        message: `log.md 存在无法解析的记录头：${header.trim()}`,
        paths: ['log.md'],
      })
    }
  }

  const sections = log.split(/^## /m).slice(1)
  for (const section of sections) {
    const normalized = `## ${section}`.trim()
    const [header, ...detailLines] = normalized.split('\n')
    if (!LOG_HEADER_PATTERN.test(header)) {
      continue
    }
    const details = detailLines
      .map((line) => line.trim())
      .filter((line) => line.startsWith('- '))
      .map((line) => line.slice(2))
    const hasPages = details.some((detail) => detail.startsWith('pages: '))
    const hasSummary = details.some((detail) => detail.startsWith('summary: '))
    if (!hasPages || !hasSummary) {
      issues.push({
        code: 'invalid-log-format',
        message: `log.md 记录缺少 ${!hasPages ? 'pages' : 'summary'} 字段：${header}`,
        paths: ['log.md'],
      })
    }
  }

  return dedupeValidationIssues(issues)
}

function collectIndexValidationIssues(
  indexEntries: IndexEntry[],
  pages: WikiPage[],
  checkedPathSet: Set<string>,
  hasPathFilter: boolean,
): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  const existingPaths = new Set(pages.map((page) => page.path))
  const seenPaths = new Set<string>()

  for (const entry of indexEntries) {
    if (hasPathFilter && !checkedPathSet.has(entry.path)) {
      continue
    }

    if (!entry.title || !entry.path || !entry.summary) {
      issues.push({
        code: 'invalid-index-entry',
        message: `index.md 存在不完整条目：${entry.path || '<missing path>'}`,
        paths: ['index.md'],
      })
    }

    if (seenPaths.has(entry.path)) {
      issues.push({
        code: 'duplicate-index-entry',
        message: `index.md 重复收录了页面 ${entry.path}`,
        paths: ['index.md', entry.path],
      })
    }
    seenPaths.add(entry.path)

    if (!existingPaths.has(entry.path)) {
      issues.push({
        code: 'index-target-missing',
        message: `index.md 引用了不存在的页面 ${entry.path}`,
        paths: ['index.md', entry.path],
      })
    }
  }

  return dedupeValidationIssues(issues)
}

function findStaleIssues(pages: WikiPage[], recentLogs: StructuredLogEntry[]): DeterministicLintIssue[] {
  const updatedPages = extractUpdatedPages(recentLogs)
  const candidates = pages.map((page) => {
    const title = extractTitle(page)
    return {
      page,
      title,
      directory: page.path.split('/')[0] ?? '',
      maxYear: extractMaxYear(`${page.path}\n${title}\n${page.content}`),
      topicTokens: extractTopicTokens(page.path, title, page.content),
      explicitlyHistorical: /(已过时|已归档|历史记录|历史页面|superseded|obsolete)/i.test(page.content),
    }
  })

  const issues: DeterministicLintIssue[] = []
  const seenPairs = new Set<string>()

  for (const older of candidates) {
    if (older.explicitlyHistorical || older.maxYear === null || older.topicTokens.length === 0) {
      continue
    }
    const olderYear = older.maxYear

    const newer = candidates
      .filter((candidate) => {
        if (candidate.page.path === older.page.path || candidate.directory !== older.directory) {
          return false
        }
        if (candidate.maxYear === null || candidate.maxYear <= olderYear) {
          return false
        }
        if (updatedPages.size > 0 && !updatedPages.has(candidate.page.path)) {
          return false
        }
        return candidate.topicTokens.some((token) => older.topicTokens.includes(token))
      })
      .sort((left, right) => (right.maxYear ?? 0) - (left.maxYear ?? 0))[0]

    if (!newer) {
      continue
    }

    const pairKey = [older.page.path, newer.page.path].sort().join('::')
    if (seenPairs.has(pairKey)) {
      continue
    }
    seenPairs.add(pairKey)

    issues.push({
      type: 'stale',
      description: `页面 ${older.page.path} 的内容年份停留在 ${olderYear}，而 ${newer.page.path} 已提供 ${newer.maxYear} 的同主题更新，可能已被 supersede`,
      pages: [older.page.path, newer.page.path],
      suggestedFix: `检查 ${older.page.path} 是否应标记为历史页面，并链接到 ${newer.page.path}`,
      confidence: updatedPages.has(newer.page.path) ? 0.92 : 0.72,
      suggestedFollowup: `核对 ${older.title} 与 ${newer.title} 是否应合并或在旧页中标明已被更新`,
    })
  }

  return issues
}

function createCheckedPathSet(pages: WikiPage[], paths?: string[]): Set<string> {
  if (!paths || paths.length === 0) {
    return new Set(pages.map((page) => page.path))
  }

  const normalized = new Set(paths.map((pagePath) => normalizeWikiPath(pagePath)))
  return new Set(pages.map((page) => page.path).filter((pagePath) => normalized.has(pagePath)))
}

function shouldIncludeIssue(issuePaths: string[], checkedPathSet: Set<string>, hasPathFilter: boolean): boolean {
  if (!hasPathFilter) {
    return true
  }
  return issuePaths.some((pagePath) => checkedPathSet.has(pagePath))
}

function resolveWikiLink(link: string, existingPaths: Set<string>): string | null {
  const normalized = link.trim().replace(/\s+/g, '-').toLowerCase()
  const candidates = [
    `topics/${normalized}.md`,
    `entities/${normalized}.md`,
    `analyses/${normalized}.md`,
    `comparisons/${normalized}.md`,
  ]
  return candidates.find((candidate) => existingPaths.has(candidate)) ?? null
}

function collectMalformedLinkIssues(pagePath: string, content: string): DeterministicLintIssue[] {
  const issues: DeterministicLintIssue[] = []

  if (/\]\((?:https?:\/\/[^)\s]+\/)?(?:\??\/?query\?page=|\/\?page=)/i.test(content)) {
    issues.push({
      type: 'link-format',
      description: `页面 ${pagePath} 包含指向 Query 或 page URL 的内部链接，应改为规范 Wiki 内链`,
      pages: [pagePath],
      confidence: 1,
      suggestedFix: '将内部跳转统一改为规范 Wiki 内链，不要把 /query?page= 或 /?page= 这种前端 URL 写入正文',
    })
  }

  if (/\]\(wiki:[^)]+\)/i.test(content)) {
    issues.push({
      type: 'link-format',
      description: `页面 ${pagePath} 落盘了前端专用 wiki: 协议链接，应改为规范 Wiki 内链`,
      pages: [pagePath],
      confidence: 1,
      suggestedFix: '移除正文中的 wiki: 协议链接，改为规范 Wiki 内链',
    })
  }

  if (/\[\[\s+[^\]]+\]\]|\[\[[^\]]+\s+\]\]/.test(content)) {
    issues.push({
      type: 'link-format',
      description: `页面 ${pagePath} 存在带多余空格的 Wiki 双链，应规范为 [[标题]]`,
      pages: [pagePath],
      confidence: 0.96,
      suggestedFix: '去掉 Wiki 双链内部首尾多余空格，统一为 [[标题]]',
    })
  }

  return issues
}

function extractUpdatedPages(recentLogs: StructuredLogEntry[]): Set<string> {
  const updatedPages = new Set<string>()
  for (const entry of recentLogs) {
    const pageDetail = entry.details.find((detail) => detail.startsWith('pages: '))
    if (!pageDetail) {
      continue
    }
    for (const pagePath of pageDetail
      .slice('pages: '.length)
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)) {
      if (pagePath !== 'none') {
        updatedPages.add(pagePath)
      }
    }
  }
  return updatedPages
}

function extractTitle(page: WikiPage): string {
  return page.content.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? page.path.split('/').pop()?.replace(/\.md$/, '') ?? page.path
}

function extractMaxYear(text: string): number | null {
  const years = Array.from(text.matchAll(/\b(19|20)\d{2}\b/g)).map((match) => Number(match[0]))
  if (years.length === 0) {
    return null
  }
  return Math.max(...years)
}

function extractTopicTokens(pagePath: string, title: string, content: string): string[] {
  const stopwords = new Set([
    'topic',
    'topics',
    'entity',
    'entities',
    'analysis',
    'analyses',
    'comparison',
    'comparisons',
    'summary',
    'plan',
    'old',
    'new',
    'record',
    'records',
    'note',
    'notes',
    '总结',
    '对比',
    '分析',
    '计划',
    '旧',
    '新',
    '记录',
    '年度',
    '历史',
    '页面',
  ])
  const rawTokens = `${pagePath}\n${title}\n${content.slice(0, 120)}`
    .toLowerCase()
    .match(/[\p{Script=Han}]{2,}|[a-z][a-z0-9-]{1,}/gu)

  return Array.from(
    new Set(
      (rawTokens ?? [])
        .map((token) => token.replace(/^-+|-+$/g, ''))
        .filter((token) => token && !stopwords.has(token) && !/^(19|20)\d{2}$/.test(token)),
    ),
  )
}

function dedupeValidationIssues(issues: ValidationIssue[]): ValidationIssue[] {
  const seen = new Set<string>()
  return issues.filter((issue) => {
    const key = `${issue.code}:${issue.message}:${issue.paths.join(',')}`
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    return true
  })
}
