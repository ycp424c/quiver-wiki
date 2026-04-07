import Anthropic from '@anthropic-ai/sdk'
import type { LLMOptions, LLMProvider, Message } from './types'

export class ClaudeProvider implements LLMProvider {
  private readonly client: Anthropic

  constructor(
    private readonly model: string,
    apiKey: string,
  ) {
    this.client = new Anthropic({ apiKey })
  }

  async chat(messages: Message[], options?: LLMOptions): Promise<string> {
    const system = messages.find((message) => message.role === 'system')?.content
    const conversation = messages
      .filter((message) => message.role !== 'system')
      .map((message) => ({
        role: message.role as 'user' | 'assistant',
        content: message.content,
      }))

    const response = await this.client.messages.create(
      {
        model: this.model,
        max_tokens: options?.maxTokens ?? 4096,
        system,
        messages: conversation,
      },
      {
        signal: options?.signal,
      },
    )

    const firstBlock = response.content[0]
    return firstBlock?.type === 'text' ? firstBlock.text : ''
  }
}
