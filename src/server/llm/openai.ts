import OpenAI from 'openai'
import type {
  ChatCompletionCreateParamsNonStreaming,
  ChatCompletionCreateParamsStreaming,
  ChatCompletionMessageParam,
} from 'openai/resources/chat/completions'
import type { LLMOptions, LLMProvider, LLMStreamChunk, Message } from './types'

type DashScopeExtraBody = {
  extra_body?: {
    enable_thinking: boolean
  }
}

type JsonObjectResponseFormat = {
  response_format?: {
    type: 'json_object'
  }
}

export class OpenAIProvider implements LLMProvider {
  private readonly client: OpenAI
  private readonly isDashScopeCompatible: boolean

  constructor(
    private readonly model: string,
    apiKey: string,
    baseUrl?: string,
    private readonly config?: {
      enableThinking?: boolean
    },
  ) {
    this.client = new OpenAI({ apiKey, baseURL: baseUrl })
    this.isDashScopeCompatible = isDashScopeCompatibleBaseUrl(baseUrl)
  }

  private buildRequestBody(
    messages: Message[],
    options?: LLMOptions,
  ): ChatCompletionCreateParamsNonStreaming & DashScopeExtraBody & JsonObjectResponseFormat {
    const request: ChatCompletionCreateParamsNonStreaming & DashScopeExtraBody & JsonObjectResponseFormat = {
      model: this.model,
      messages: messages as ChatCompletionMessageParam[],
      temperature: options?.temperature ?? 0.3,
      max_tokens: options?.maxTokens ?? 4096,
    }

    if (this.isDashScopeCompatible) {
      request.extra_body = {
        enable_thinking: this.config?.enableThinking ?? false,
      }
    }

    if (options?.responseFormat === 'json_object') {
      request.response_format = {
        type: 'json_object',
      }
    }

    return request
  }

  async chat(messages: Message[], options?: LLMOptions): Promise<string> {
    const response = await this.client.chat.completions.create(
      this.buildRequestBody(messages, options),
      {
        signal: options?.signal,
      },
    )

    return response.choices[0]?.message?.content ?? ''
  }

  async *streamChat(messages: Message[], options?: LLMOptions): AsyncIterable<string | LLMStreamChunk> {
    const request = this.buildRequestBody(messages, options)
    const streamRequest: ChatCompletionCreateParamsStreaming & DashScopeExtraBody & JsonObjectResponseFormat = {
      ...request,
      stream: true,
    }
    const stream = await this.client.chat.completions.create(
      streamRequest,
      {
        signal: options?.signal,
      },
    )

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta as { content?: unknown; reasoning_content?: unknown } | undefined
      const content = typeof delta?.content === 'string' ? delta.content : ''
      const reasoning = typeof delta?.reasoning_content === 'string' ? delta.reasoning_content : ''
      if (content.length > 0 || reasoning.length > 0) {
        yield {
          content: content.length > 0 ? content : undefined,
          reasoning: reasoning.length > 0 ? reasoning : undefined,
        }
      }
    }
  }
}

function isDashScopeCompatibleBaseUrl(baseUrl: string | undefined): boolean {
  if (!baseUrl) {
    return false
  }

  try {
    const parsed = new URL(baseUrl)
    return parsed.hostname === 'dashscope.aliyuncs.com'
  } catch {
    return baseUrl.includes('dashscope.aliyuncs.com')
  }
}
