import customLocalStorage from '@/infrastructure/local-storage'

export type SavedJob = { title: string; description: string }
type Store = { byDoc: Record<string, SavedJob>; last?: SavedJob }

const limit = 30
const storageKey = (projectId: string) => 'agent-jobs:' + projectId

function read(projectId: string): Store {
  const value = customLocalStorage.getItem(storageKey(projectId))
  return value && typeof value === 'object' && value.byDoc
    ? value
    : { byDoc: {} }
}

// Remembers the job a resume was drafted for, so the match report can reuse it.
export function saveDraftJob(projectId: string, docId: string, job: SavedJob) {
  const store = read(projectId)
  const byDoc = { ...store.byDoc, [docId]: job }
  const ids = Object.keys(byDoc)
  for (const id of ids.slice(0, Math.max(0, ids.length - limit))) {
    delete byDoc[id]
  }
  customLocalStorage.setItem(storageKey(projectId), { byDoc, last: job })
}

export function saveLastJob(projectId: string, job: SavedJob) {
  const store = read(projectId)
  customLocalStorage.setItem(storageKey(projectId), { ...store, last: job })
}

export function jobForDoc(projectId: string, docId: string) {
  return read(projectId).byDoc[docId]
}

export function lastJob(projectId: string) {
  return read(projectId).last
}
