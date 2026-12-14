import { useEffect, useMemo, useRef, useState } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import { useEditorManagerContext } from '@/features/ide-react/context/editor-manager-context'
import { useEditorOpenDocContext } from '@/features/ide-react/context/editor-open-doc-context'
import { findInTree } from '@/features/file-tree/util/find-in-tree'
import OLButton from '@/shared/components/ol/ol-button'
import ResumeDraftForm, { DraftedDoc } from './resume-draft-form'
import type { ApiKeySummary } from './use-api-keys'

type Props = {
  apiKey: ApiKeySummary
  onClose: () => void
  onBusyChange: (busy: boolean) => void
}

// Connects the draft form to the open project: lists its .tex files and, once
// the server has added the drafted document, opens it and recompiles. The
// compiler uses an open document with \documentclass as the root, so the
// project's main document stays unchanged.
export default function EditorResumeDraft({
  apiKey,
  onClose,
  onBusyChange,
}: Props) {
  const { projectId, project } = useProjectContext()
  const { docs, fileTreeData } = useFileTreeData()
  const { openDocWithId } = useEditorManagerContext()
  const { currentDocumentId } = useEditorOpenDocContext()
  const [created, setCreated] = useState<DraftedDoc>()
  const [timedOut, setTimedOut] = useState(false)
  const requested = useRef(false)
  const opened = useRef(false)

  const templates = useMemo(
    () =>
      (docs ?? [])
        .filter(({ doc }) => /\.tex$/i.test(doc.name))
        .map(({ doc, path }) => ({ id: doc.id, path }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    [docs]
  )

  const inTree = Boolean(
    created && fileTreeData && findInTree(fileTreeData, created._id)
  )

  // The new document arrives in the file tree over the project's socket.
  useEffect(() => {
    if (!created) return
    if (inTree) {
      if (!requested.current) {
        requested.current = true
        openDocWithId(created._id)
      }
      return
    }
    const timer = window.setTimeout(() => setTimedOut(true), 15000)
    return () => window.clearTimeout(timer)
  }, [created, inTree, openDocWithId])

  useEffect(() => {
    if (created && currentDocumentId === created._id && !opened.current) {
      opened.current = true
      // Let the compiler pick up the newly opened root document first.
      window.setTimeout(() => window.dispatchEvent(new Event('pdf:recompile')))
      onBusyChange(false)
      onClose()
    }
  }, [created, currentDocumentId, onBusyChange, onClose])

  if (created) {
    return timedOut && !inTree ? (
      <div className="d-flex flex-column gap-3">
        <p role="status" className="mb-0">
          Created <strong>{created.name}</strong>. Open it from the file tree
          and recompile to see your resume.
        </p>
        <div className="d-flex justify-content-end">
          <OLButton
            onClick={() => {
              onBusyChange(false)
              onClose()
            }}
          >
            Close
          </OLButton>
        </div>
      </div>
    ) : (
      <p role="status" className="mb-0">
        Created <strong>{created.name}</strong>. Opening and compiling…
      </p>
    )
  }

  return (
    <ResumeDraftForm
      projectId={projectId}
      apiKey={apiKey}
      templates={templates}
      defaultTemplateId={project?.rootDocId ?? undefined}
      onBusyChange={onBusyChange}
      onCreated={doc => {
        onBusyChange(true)
        setCreated(doc)
      }}
      onCancel={onClose}
    />
  )
}
