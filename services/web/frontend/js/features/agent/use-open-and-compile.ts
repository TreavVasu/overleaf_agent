import { useCallback, useEffect, useRef, useState } from 'react'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { findInTree } from '@/features/file-tree/util/find-in-tree'

type Status = 'idle' | 'opening' | 'done' | 'timeout'

// Opens a document the server just created or changed, then recompiles. The
// compiler uses an open document with \documentclass as the root, so the
// project's main document is unchanged. A new document reaches the file tree
// over the project's socket, so wait for it.
export function useOpenAndCompile() {
  const { fileTreeData } = useFileTreeData()
  const { openDocWithId } = useEditorManagerContext()
  const { currentDocumentId } = useEditorOpenDocContext()
  const [target, setTarget] = useState<{ id: string; run: number }>()
  const [status, setStatus] = useState<Status>('idle')
  const opened = useRef<number>()
  const compiled = useRef<number>()
  const runs = useRef(0)

  const inTree = Boolean(
    target && fileTreeData && findInTree(fileTreeData, target.id)
  )

  useEffect(() => {
    if (!target) return
    if (inTree) {
      if (opened.current !== target.run) {
        opened.current = target.run
        openDocWithId(target.id)
      }
      return
    }
    const timer = window.setTimeout(() => setStatus('timeout'), 15000)
    return () => window.clearTimeout(timer)
  }, [target, inTree, openDocWithId])

  useEffect(() => {
    if (
      target &&
      currentDocumentId === target.id &&
      opened.current === target.run &&
      compiled.current !== target.run
    ) {
      compiled.current = target.run
      // Let the compiler pick up the newly opened root document first.
      window.setTimeout(
        () => window.dispatchEvent(new Event('pdf:recompile')),
        300
      )
      setStatus('done')
    }
  }, [target, currentDocumentId])

  const show = useCallback((id: string) => {
    runs.current++
    setStatus('opening')
    setTarget({ id, run: runs.current })
  }, [])

  return { show, status }
}
