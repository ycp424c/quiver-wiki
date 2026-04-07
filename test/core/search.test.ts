import { describe, expect, it } from 'vitest'
import { WikiSearch } from '../../src/server/core/search'

describe('WikiSearch', () => {
  it('indexes and searches pages', () => {
    const search = new WikiSearch()
    search.rebuild([
      { path: 'topics/fitness.md', content: '# 健身\n\n每周跑步三次，搭配力量训练。' },
      { path: 'topics/react.md', content: '# React\n\n使用 hooks 管理组件状态。' },
      { path: 'entities/baldurs-gate.md', content: "# Baldur's Gate 3\n\nRPG 游戏，2023 年发布。" },
    ])

    const results = search.query('跑步')
    expect(results.length).toBeGreaterThan(0)
    expect(results[0].path).toBe('topics/fitness.md')
  })

  it('returns empty for no match', () => {
    const search = new WikiSearch()
    search.rebuild([])
    expect(search.query('anything')).toEqual([])
  })
})
