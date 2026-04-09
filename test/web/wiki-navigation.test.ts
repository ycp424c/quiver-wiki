import { describe, expect, it } from 'vitest'
import { buildWikiBrowserHref, scrollElementToTop } from '../../src/web/lib/wiki-navigation'

describe('wiki navigation helpers', () => {
  it('builds wiki browser hrefs on the root route instead of the current route', () => {
    expect(buildWikiBrowserHref('topics/fitness.md')).toBe('/?page=topics%2Ffitness.md')
  })

  it('scrolls the active wiki container back to top', () => {
    const element = {
      scrollTop: 128,
    }

    scrollElementToTop(element)

    expect(element.scrollTop).toBe(0)
  })
})
