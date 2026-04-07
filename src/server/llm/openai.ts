import OpenAI from 'openai'
import type { LLMOptions, LLMProvider, Message } from './types'

export class OpenAIProvider implements LLMProvider {
  private readonly client: OpenAI

  constructor(
    private readonly model: string,
    apiKey: string,
    baseUrl?: string,
  ) {
    this.client = new OpenAI({ apiKey, baseURL: baseUrl })
  }

  async chat(messages: Message[], options?: LLMOptions): Promise<string> {
    const response = await this.client.chat.completions.create(
      {
        model: this.model,
        messages,
        temperature: options?.temperature ?? 0.3,
        max_tokens: options?.maxTokens ?? 4096,
      },
      {
        signal: options?.signal,
      },
    )

    return response.choices[0]?.message?.content ?? ''
  }
}
