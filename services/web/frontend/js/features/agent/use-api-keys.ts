import { useEffect, useReducer, useState } from 'react'
import { getJSON } from '@/infrastructure/fetch-json'
import useEventListener from '@/shared/hooks/use-event-listener'

export type ApiKeySummary = {
  id: string
  provider: string
  sdk: string
  hint: string
  validThrough: string | null
  expired: boolean
  // Where the server would send requests, or null for an unsupported provider.
  destination?: { base: string; model: string } | null
}

export const apiKeysPath = '/user/api-keys'

export function notifyApiKeysChanged() {
  window.dispatchEvent(new Event('local-api-keys-changed'))
}

export function useApiKeys() {
  const [keys, setKeys] = useState<ApiKeySummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [revision, refresh] = useReducer(n => n + 1, 0)

  useEventListener('local-api-keys-changed', refresh)
  useEventListener('focus', refresh)

  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    getJSON<ApiKeySummary[]>(apiKeysPath, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setKeys(data)
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      })
    return () => controller.abort()
  }, [revision])

  return { keys, failed, refresh }
}
