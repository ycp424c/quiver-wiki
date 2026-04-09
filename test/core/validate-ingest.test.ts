import { describe, expect, it } from 'vitest'
import { collectDeterministicLintIssues } from '../../src/server/core/validate-ingest'

describe('collectDeterministicLintIssues', () => {
  it('flags malformed internal wiki links before they become broken navigation', () => {
    const issues = collectDeterministicLintIssues(
      [
        {
          path: 'topics/fitness.md',
          content: [
            '# 健身',
            '',
            '内部链接不应写成 [查看总结](/query?page=topics/fitness-summary.md)。',
            '也不应把前端协议写进正文：[查看计划](wiki:topics/fitness-plan.md)。',
            '双链也不应保留多余空格：[[ 健身计划 ]].',
          ].join('\n'),
        },
      ],
      '# Wiki Index\n\n## Topics\n- [健身](topics/fitness.md) — 运动与训练\n',
      [],
    )

    expect(issues).toContainEqual(
      expect.objectContaining({
        type: 'link-format',
        pages: ['topics/fitness.md'],
      }),
    )
  })
})
