import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OpenAIProvider } from '../../src/server/llm/openai'

const createMock = vi.fn()

vi.mock('openai', () => {
  return {
    default: class OpenAI {
      public readonly chat = {
        completions: {
          create: createMock,
        },
      }
    },
  }
})

describe('OpenAIProvider', () => {
  beforeEach(() => {
    createMock.mockReset()
  })

  it('passes enable_thinking to DashScope compatible chat requests', async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
    })

    const provider = new OpenAIProvider(
      'qwen3.5-flash-2026-02-23',
      'test-key',
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
      { enableThinking: false },
    )

    await provider.chat([{ role: 'user', content: 'hello' }])

    expect(createMock).toHaveBeenCalledTimes(1)
    expect(createMock.mock.calls[0]?.[0]).toMatchObject({
      model: 'qwen3.5-flash-2026-02-23',
      extra_body: {
        enable_thinking: false,
      },
    })
  })

  it('adds json_object response format when requested', async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: '{"ok":true}' } }],
    })

    const provider = new OpenAIProvider(
      'qwen3.5-flash-2026-02-23',
      'test-key',
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
      { enableThinking: false },
    )

    await provider.chat([{ role: 'user', content: 'hello' }], { responseFormat: 'json_object' })

    expect(createMock).toHaveBeenCalledTimes(1)
    expect(createMock.mock.calls[0]?.[0]).toMatchObject({
      response_format: {
        type: 'json_object',
      },
    })
  })

  it('does not add DashScope-specific thinking flag for non-DashScope endpoints', async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
    })

    const provider = new OpenAIProvider(
      'gpt-4o',
      'test-key',
      'https://api.openai.com/v1',
      { enableThinking: false },
    )

    await provider.chat([{ role: 'user', content: 'hello' }])

    expect(createMock).toHaveBeenCalledTimes(1)
    expect(createMock.mock.calls[0]?.[0]).not.toHaveProperty('extra_body')
  })

  it('defaults to disabling thinking for DashScope when config is absent', async () => {
    createMock.mockResolvedValue({
      choices: [{ message: { content: 'ok' } }],
    })

    const provider = new OpenAIProvider(
      'qwen3.5-flash-2026-02-23',
      'test-key',
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
    )

    await provider.chat([{ role: 'user', content: 'hello' }])

    expect(createMock).toHaveBeenCalledTimes(1)
    expect(createMock.mock.calls[0]?.[0]).toMatchObject({
      extra_body: {
        enable_thinking: false,
      },
    })
  })
})
