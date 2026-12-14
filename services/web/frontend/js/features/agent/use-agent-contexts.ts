import { useEffect, useReducer, useState } from 'react'
import { FetchError, getJSON } from '@/infrastructure/fetch-json'
import useEventListener from '@/shared/hooks/use-event-listener'

export type AgentContextSummary = {
  id: string
  revision: number
  title: string
  preview?: string
  length?: number
  group?: string | null
}

export type ContextSection = {
  group: string | null
  items: AgentContextSummary[]
}

// Ungrouped contexts come first, then each group in the order it first appears.
export function groupContexts(contexts: AgentContextSummary[]) {
  const loose: AgentContextSummary[] = []
  const groups = new Map<string, AgentContextSummary[]>()
  for (const context of contexts) {
    const group = context.group?.trim()
    if (!group) loose.push(context)
    else groups.set(group, [...(groups.get(group) ?? []), context])
  }
  const sections: ContextSection[] = loose.length
    ? [{ group: null, items: loose }]
    : []
  for (const [group, items] of groups) sections.push({ group, items })
  return sections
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
  if (typeof message === 'string' && message) return message
  // A route the running server doesn't have yet: it was started before an
  // update and needs a restart.
  if (error instanceof FetchError && error.response?.status === 404) {
    return 'The server doesn’t have this feature yet. Restart Overleaf (Ctrl+C, then npm run local) and try again.'
  }
  return fallback
}
