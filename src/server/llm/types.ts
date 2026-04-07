export interface Message {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface LLMOptions {
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}

export interface LLMProvider {
  chat(messages: Message[], options?: LLMOptions): Promise<string>
  streamChat?(messages: Message[], options?: LLMOptions): AsyncIterable<string>
}

export interface LLMConfig {
  provider: 'openai' | 'claude' | 'ollama'
  model: string
  apiKey?: string
  baseUrl?: string
  contextWindowTokens?: number
}
