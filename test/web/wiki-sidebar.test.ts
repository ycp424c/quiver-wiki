import { describe, expect, it } from 'vitest'
import {
  formatWikiPageUpdatedAt,
  groupWikiPagesBySection,
  initializeExpandedSections,
  type SidebarPage,
  toggleExpandedSection,
} from '../../src/web/lib/wiki-sidebar'

describe('wiki sidebar helpers', () => {
  it('sorts pages by updatedAt descending inside each section', () => {
    const pages: SidebarPage[] = [
      { path: 'topics/fitness.md', title: '健身', updatedAt: 1700100000000 },
      { path: 'topics/running.md', title: '跑步', updatedAt: 1700200000000 },
      { path: 'entities/react.md', title: 'React', updatedAt: 1700150000000 },
    ]

    expect(groupWikiPagesBySection(pages)).toEqual([
      [
        'entities',
        [{ path: 'entities/react.md', title: 'React', updatedAt: 1700150000000 }],
      ],
      [
        'topics',
        [
          { path: 'topics/running.md', title: '跑步', updatedAt: 1700200000000 },
          { path: 'topics/fitness.md', title: '健身', updatedAt: 1700100000000 },
        ],
      ],
    ])
  })

  it('formats updatedAt into a visible local label', () => {
    expect(formatWikiPageUpdatedAt(1700200000000)).toBe('2023/11/17 13:46')
  })

  it('expands all sections by default', () => {
    expect(initializeExpandedSections(['entities', 'topics'])).toEqual(new Set(['entities', 'topics']))
  })

  it('toggles expanded sections on header click', () => {
    const expanded = new Set(['entities', 'topics'])

    expect(toggleExpandedSection(expanded, 'topics')).toEqual(new Set(['entities']))
    expect(toggleExpandedSection(new Set(['entities']), 'topics')).toEqual(new Set(['entities', 'topics']))
  })
})
