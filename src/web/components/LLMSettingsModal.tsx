import { useEffect, useState, type ReactNode } from 'react'
import { type LLMSettingsForm, type ProviderOption, useLLMSettings } from '../hooks/useLLMSettings'

export default function LLMSettingsModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean
  onClose: () => void
  onSaved: (config: LLMSettingsForm) => void
}) {
  const {
    form,
    setForm,
    setProvider,
    models,
    loading,
    saving,
    discovering,
    error,
    saveMessage,
    manualMode,
    setManualMode,
    refreshModels,
    saveSettings,
  } = useLLMSettings(open)
  const [showApiKey, setShowApiKey] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  if (!open) {
    return null
  }

  async function handleSave() {
    const saved = await saveSettings()
    if (saved) {
      onSaved(saved)
      window.setTimeout(() => {
        onClose()
      }, 150)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 px-4 py-6" onClick={onClose}>
      <div
        className="w-full max-w-2xl rounded-[2rem] bg-white shadow-2xl ring-1 ring-slate-200"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="border-b border-slate-200 px-6 py-5">
          <p className="text-xs uppercase tracking-[0.24em] text-slate-400">Global LLM Config</p>
          <div className="mt-2 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-2xl font-semibold text-slate-950">模型设置</h2>
              <p className="mt-2 text-sm text-slate-500">
                保存后直接写入 <code className="rounded bg-slate-100 px-1.5 py-0.5">config.json</code>，立即影响 Query / Ingest / Lint。
              </p>
            </div>
            <button
              type="button"
              className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>

        <div className="space-y-5 px-6 py-6">
          {loading ? <p className="text-sm text-slate-500">正在加载当前配置...</p> : null}

          <Field label="Provider">
            <select
              value={form.provider}
              onChange={(event) => setProvider(event.target.value as ProviderOption)}
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none transition focus:border-slate-400 focus:bg-white"
            >
              <option value="openai">OpenAI Compatible</option>
              <option value="claude">Claude</option>
              <option value="ollama">Ollama</option>
            </select>
          </Field>

          <Field
            label="Model"
            actions={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void refreshModels()}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100"
                >
                  {discovering ? '刷新中...' : '刷新模型'}
                </button>
                <button
                  type="button"
                  onClick={() => setManualMode((current) => !current)}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100"
                >
                  {manualMode ? '使用发现列表' : '手动输入'}
                </button>
              </div>
            }
          >
            {!manualMode && models.length > 0 ? (
              <select
                value={form.model}
                onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none transition focus:border-slate-400 focus:bg-white"
              >
                {models.map((model) => (
                  <option key={model} value={model}>
                    {model}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={form.model}
                onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))}
                placeholder="手动输入模型，例如 gpt-4o / claude-sonnet-4-20250514"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none transition focus:border-slate-400 focus:bg-white"
              />
            )}
            <p className="mt-2 text-xs text-slate-500">
              {manualMode
                ? '当前为手动模式。即使模型发现失败，仍可直接输入并保存。'
                : '当前优先使用自动发现的模型列表。'}
            </p>
          </Field>

          <Field label="Base URL">
            <input
              type="text"
              value={form.baseUrl}
              onChange={(event) => setForm((current) => ({ ...current, baseUrl: event.target.value }))}
              placeholder="例如 https://api.openai.com/v1"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none transition focus:border-slate-400 focus:bg-white"
            />
          </Field>

          <Field label="上下文窗口 Token">
            <input
              type="number"
              min={2048}
              max={2000000}
              step={1024}
              value={form.contextWindowTokens}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  contextWindowTokens: Number.isFinite(Number(event.target.value))
                    ? Math.max(2048, Math.trunc(Number(event.target.value)))
                    : current.contextWindowTokens,
                }))
              }
              placeholder="例如 128000"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none transition focus:border-slate-400 focus:bg-white"
            />
            <p className="mt-2 text-xs text-slate-500">
              ingest 预算会按该值动态计算。不同模型请填写对应上下文大小。
            </p>
          </Field>

          {form.provider === 'openai' ? (
            <Field label="思考模式">
              <label className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-slate-800">启用 Thinking</p>
                  <p className="mt-1 text-xs text-slate-500">
                    对 DashScope 兼容接口下的 Qwen 混合思考模型生效。关闭后会透传
                    <code className="mx-1 rounded bg-slate-100 px-1.5 py-0.5">enable_thinking=false</code>
                    。
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={form.enableThinking}
                  onChange={(event) => setForm((current) => ({ ...current, enableThinking: event.target.checked }))}
                  className="h-5 w-5 rounded border-slate-300 text-slate-900 focus:ring-slate-400"
                />
              </label>
            </Field>
          ) : null}

          <Field
            label="API Key"
            actions={
              <button
                type="button"
                onClick={() => setShowApiKey((current) => !current)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-100"
              >
                {showApiKey ? '隐藏' : '显示'}
              </button>
            }
          >
            <input
              type={showApiKey ? 'text' : 'password'}
              value={form.apiKey}
              onChange={(event) => setForm((current) => ({ ...current, apiKey: event.target.value }))}
              placeholder="保存后会明文写入 config.json"
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 outline-none transition focus:border-slate-400 focus:bg-white"
            />
          </Field>

          {error ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">{error}</div>
          ) : null}
          {saveMessage ? (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              {saveMessage}
            </div>
          ) : null}
        </div>

        <footer className="flex justify-end gap-3 border-t border-slate-200 px-6 py-5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-slate-300 px-4 py-3 text-sm font-medium text-slate-700"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || !form.model.trim()}
            className="rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white disabled:opacity-50"
          >
            {saving ? '保存中...' : '保存配置'}
          </button>
        </footer>
      </div>
    </div>
  )
}

function Field({
  label,
  children,
  actions,
}: {
  label: string
  children: ReactNode
  actions?: ReactNode
}) {
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-3">
        <label className="text-sm font-medium text-slate-700">{label}</label>
        {actions}
      </div>
      {children}
    </div>
  )
}
