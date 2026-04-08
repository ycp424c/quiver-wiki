import { useCallback, useEffect, useMemo, useState } from 'react'

export type ProviderOption = 'openai' | 'claude' | 'ollama'

export interface LLMSettingsForm {
  provider: ProviderOption
  model: string
  apiKey: string
  baseUrl: string
  contextWindowTokens: number
  enableThinking: boolean
}

export interface ModelDiscoveryPayload {
  models: string[]
  source: 'remote' | 'manual-only'
  error?: string
}

const DEFAULT_BASE_URLS: Record<ProviderOption, string> = {
  openai: 'https://api.openai.com/v1',
  claude: 'https://api.anthropic.com',
  ollama: 'http://localhost:11434',
}
const DEFAULT_CONTEXT_WINDOW_TOKENS = 128000

const EMPTY_FORM: LLMSettingsForm = {
  provider: 'openai',
  model: '',
  apiKey: '',
  baseUrl: DEFAULT_BASE_URLS.openai,
  contextWindowTokens: DEFAULT_CONTEXT_WINDOW_TOKENS,
  enableThinking: false,
}

export function useLLMSettings(open: boolean) {
  const [form, setForm] = useState<LLMSettingsForm>(EMPTY_FORM)
  const [models, setModels] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [discovering, setDiscovering] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [manualMode, setManualMode] = useState(false)

  const loadSettings = useCallback(async () => {
    setLoading(true)
    setError(null)
    setSaveMessage(null)
    try {
      const response = await fetch('/api/settings/llm')
      const data = (await response.json()) as { llm: LLMSettingsForm }
      const nextForm = {
        ...data.llm,
        baseUrl: data.llm.baseUrl || DEFAULT_BASE_URLS[data.llm.provider],
        apiKey: data.llm.apiKey ?? '',
        contextWindowTokens:
          typeof data.llm.contextWindowTokens === 'number' && Number.isFinite(data.llm.contextWindowTokens)
            ? Math.trunc(data.llm.contextWindowTokens)
            : DEFAULT_CONTEXT_WINDOW_TOKENS,
        enableThinking: data.llm.enableThinking === true,
      }
      setForm(nextForm)
      await refreshModels(nextForm)
    } catch (loadError) {
      setError(`加载模型配置失败: ${String(loadError)}`)
    } finally {
      setLoading(false)
    }
  }, [])

  const refreshModels = useCallback(async (override?: LLMSettingsForm) => {
    const target = override ?? form
    setDiscovering(true)
    setError(null)
    try {
      const response = await fetch('/api/settings/llm/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(target),
      })
      const data = (await response.json()) as ModelDiscoveryPayload | { error: string }

      if ('error' in data && !('models' in data)) {
        setModels([])
        setManualMode(true)
        setError(data.error)
        return
      }

      setModels(data.models)
      if (data.error) {
        setError(data.error)
      }
      const hasMatchingModel = data.models.includes(target.model)
      setManualMode(data.source === 'manual-only' || (!hasMatchingModel && target.model.length > 0))
    } catch (discoverError) {
      setModels([])
      setManualMode(true)
      setError(`拉取模型失败: ${String(discoverError)}`)
    } finally {
      setDiscovering(false)
    }
  }, [form])

  const saveSettings = useCallback(async () => {
    setSaving(true)
    setError(null)
    setSaveMessage(null)

    try {
      const response = await fetch('/api/settings/llm', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const data = (await response.json()) as { llm?: LLMSettingsForm; error?: string }
      if (!response.ok) {
        throw new Error(data.error ?? '保存失败')
      }

      setSaveMessage('配置已保存')
      return data.llm ?? form
    } catch (saveError) {
      setError(`保存模型配置失败: ${String(saveError)}`)
      return null
    } finally {
      setSaving(false)
    }
  }, [form])

  const setProvider = useCallback((provider: ProviderOption) => {
    const nextForm = {
      ...form,
      provider,
      baseUrl: DEFAULT_BASE_URLS[provider],
    }
    setForm(nextForm)
    void refreshModels(nextForm)
  }, [form, refreshModels])

  useEffect(() => {
    if (open) {
      void loadSettings()
    }
  }, [loadSettings, open])

  const selectableModels = useMemo(() => {
    if (!form.model || models.includes(form.model)) {
      return models
    }
    return [form.model, ...models]
  }, [form.model, models])

  return {
    form,
    setForm,
    setProvider,
    models: selectableModels,
    loading,
    saving,
    discovering,
    error,
    saveMessage,
    manualMode,
    setManualMode,
    refreshModels,
    saveSettings,
  }
}
