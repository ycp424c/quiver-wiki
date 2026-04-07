import type { LLMOptions, LLMProvider, Message } from './types'

interface OllamaChatResponse {
  message?: {
    content?: string
  }
}

export class OllamaProvider implements LLMProvider {
  constructor(
    private readonly model: string,
    private readonly baseUrl = 'http://localhost:11434',
  ) {}

  async chat(messages: Message[], options?: LLMOptions): Promise<string> {
    const response = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: options?.signal,
      body: JSON.stringify({
        model: this.model,
        messages,
        stream: false,
        options: {
          temperature: options?.temperature ?? 0.3,
          num_predict: options?.maxTokens ?? 4096,
        },
      }),
    })

    const data = (await response.json()) as OllamaChatResponse
    return data.message?.content ?? ''
  }
}
