import { useState } from 'react'
import MarkdownView from '../components/MarkdownView'
import { buildWikiBrowserHref } from '../lib/wiki-navigation'

interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
  references?: string[]
  citations?: Array<{ pages: string[]; claim: string }>
  pagesUpdated?: string[]
  pagesCreated?: string[]
}

export default function QueryChat() {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSend() {
    const question = input.trim()
    if (!question || loading) {
      return
    }

    setInput('')
    setMessages((current) => [...current, { role: 'user', content: question }])
    setLoading(true)

    try {
      const response = await fetch('/api/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question }),
      })
      const data = (await response.json()) as {
        answer: string
        references?: string[]
        citations?: Array<{ pages: string[]; claim: string }>
        pagesUpdated?: string[]
        pagesCreated?: string[]
        error?: string
      }
      if (!response.ok) {
        throw new Error(data.error ?? '查询失败')
      }

      setMessages((current) => [
        ...current,
        {
          role: 'assistant',
          content: data.answer,
          references: data.references ?? [],
          citations: data.citations ?? [],
          pagesUpdated: data.pagesUpdated ?? [],
          pagesCreated: data.pagesCreated ?? [],
        },
      ])
    } catch (error) {
      setMessages((current) => [
        ...current,
        {
          role: 'assistant',
          content: `查询失败: ${String(error)}`,
        },
      ])
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="h-full overflow-auto px-8 py-8">
      <div className="mx-auto flex h-full max-w-5xl flex-col rounded-[2rem] bg-white shadow-sm ring-1 ring-slate-200">
        <header className="border-b border-slate-200 px-6 py-5">
          <p className="text-xs uppercase tracking-[0.24em] text-slate-400">Query</p>
          <h2 className="mt-2 text-3xl font-semibold text-slate-950">基于 Wiki 的问答</h2>
        </header>

        <div className="flex-1 space-y-4 overflow-auto px-6 py-6">
          {messages.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 px-6 py-12 text-center text-slate-400">
              输入问题后，系统会基于 Wiki 内容生成回答，并标注引用页面。
            </div>
          ) : null}

          {messages.map((message, index) => (
            <div key={index} className={`flex ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-3xl rounded-3xl px-5 py-4 ${
                  message.role === 'user' ? 'bg-slate-900 text-white' : 'bg-slate-50 text-slate-800'
                }`}
              >
                {message.role === 'assistant' ? <MarkdownView content={message.content} /> : <p>{message.content}</p>}

                {message.references?.length ? (
                  <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-200/70 pt-4">
                    {message.references.map((reference) => (
                      <a
                        key={reference}
                        href={buildWikiBrowserHref(reference)}
                        className="rounded-full bg-white px-3 py-1 text-xs text-sky-700 ring-1 ring-slate-200"
                      >
                        {reference}
                      </a>
                    ))}
                  </div>
                ) : null}

                {message.citations?.length ? (
                  <div className="mt-3 space-y-1 text-xs text-slate-500">
                    {message.citations.map((citation, index) => (
                      <p key={`${citation.claim}-${index}`}>
                        依据: {citation.claim} ({citation.pages.join(', ')})
                      </p>
                    ))}
                  </div>
                ) : null}

                {message.pagesUpdated?.length ? (
                  <p className="mt-3 text-xs text-emerald-600">已更新 {message.pagesUpdated.length} 个 Wiki 页面</p>
                ) : null}
                {message.pagesCreated?.length ? (
                  <p className="mt-2 text-xs text-emerald-600">已创建 {message.pagesCreated.length} 个派生页面</p>
                ) : null}
              </div>
            </div>
          ))}

          {loading ? (
            <div className="flex justify-start">
              <div className="rounded-3xl bg-slate-50 px-5 py-4 text-slate-500">正在思考...</div>
            </div>
          ) : null}
        </div>

        <div className="border-t border-slate-200 px-6 py-5">
          <div className="flex gap-3">
            <input
              type="text"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void handleSend()
                }
              }}
              placeholder="例如：我 2024 年的健身变化是什么？"
              className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none transition focus:border-slate-400 focus:bg-white"
            />
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={loading}
              className="rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white disabled:opacity-50"
            >
              发送
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}
