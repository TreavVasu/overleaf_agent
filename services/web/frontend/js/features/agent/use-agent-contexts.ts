import { useEffect, useReducer, useState } from 'react'
import { FetchError, getJSON } from '@/infrastructure/fetch-json'
import useEventListener from '@/shared/hooks/use-event-listener'

export type AgentContextSummary = {
  id: string
  revision: number
  title: string
}

export type AgentContext = AgentContextSummary & { text: string }

export const agentContextsPath = '/user/agent-contexts'

export function notifyAgentContextsChanged() {
  window.dispatchEvent(new Event('local-agent-contexts-changed'))
}

// The server only offers contexts when local accounts are enabled, so a 404
// means the feature is unavailable rather than that loading failed.
export function useAgentContexts() {
  const [contexts, setContexts] = useState<AgentContextSummary[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [revision, refresh] = useReducer(n => n + 1, 0)

  useEventListener('local-agent-contexts-changed', refresh)
  useEventListener('focus', refresh)

  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    getJSON<AgentContextSummary[]>(agentContextsPath, {
      signal: controller.signal,
    })
      .then(data => {
        if (!controller.signal.aborted) setContexts(data)
      })
      .catch(error => {
        if (controller.signal.aborted) return
        if (error instanceof FetchError && error.response?.status === 404) {
          setUnavailable(true)
        } else {
          setFailed(true)
        }
      })
    return () => controller.abort()
  }, [revision])

  return { contexts, failed, unavailable, refresh }
}

export function errorMessage(error: unknown, fallback: string) {
  const message = error instanceof FetchError ? error.data?.error : undefined
  return typeof message === 'string' && message ? message : fallback
}
