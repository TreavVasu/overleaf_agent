import { useMemo, useState } from 'react'
import { useProjectContext } from '@/shared/context/project-context'
import { useFileTreeData } from '@/shared/context/file-tree-data-context'
import MaterialIcon from '@/shared/components/material-icon'
import OLButton from '@/shared/components/ol/ol-button'
import ResumeDraftForm, { DraftedDoc } from './resume-draft-form'
import ReviseForm from './revise-form'
import { jobForDoc, saveDraftJob } from './job-store'
import { useOpenAndCompile } from './use-open-and-compile'
import type { ApiKeySummary } from './use-api-keys'

type Props = {
  apiKey: ApiKeySummary
  onClose: () => void
  onBusyChange: (busy: boolean) => void
}

// Drafts a resume, opens and compiles it, then lets the user ask for changes.
// Each follow-up sends the current resume and the earlier requests again.
export default function EditorResumeDraft({
  apiKey,
  onClose,
  onBusyChange,
}: Props) {
  const { projectId, project } = useProjectContext()
  const { docs } = useFileTreeData()
  const { show, status } = useOpenAndCompile()
  const [current, setCurrent] = useState<DraftedDoc>()
  const [history, setHistory] = useState<string[]>([])

  const templates = useMemo(
    () =>
      (docs ?? [])
        .filter(({ doc }) => /\.tex$/i.test(doc.name))
        .map(({ doc, path }) => ({ id: doc.id, path }))
        .sort((a, b) => a.path.localeCompare(b.path)),
    [docs]
  )

  if (!current) {
    return (
      <ResumeDraftForm
        projectId={projectId}
        apiKey={apiKey}
        templates={templates}
        defaultTemplateId={project?.rootDocId ?? undefined}
        onBusyChange={onBusyChange}
        onCreated={doc => {
          setCurrent(doc)
          show(doc._id)
        }}
        onCancel={onClose}
      />
    )
  }

  const job = jobForDoc(projectId, current._id)

  return (
    <div className="d-flex flex-column gap-3">
      <p role="status" className="mb-0 agent-followup-status">
        <MaterialIcon
          type={status === 'done' ? 'check_circle' : 'progress_activity'}
        />
        {status === 'timeout' ? (
          <span>
            Saved <strong>{current.name}</strong>. Open it from the file tree
            and recompile to see it.
          </span>
        ) : status === 'done' ? (
          <span>
            <strong>{current.name}</strong> is open and compiling. Check the PDF
            preview.
          </span>
        ) : (
          <span>
            Saved <strong>{current.name}</strong>. Opening and compiling…
          </span>
        )}
      </p>

      {history.length > 0 && (
        <div>
          <div className="small agent-revise-hint">Changes so far</div>
          <ol className="agent-followup-history">
            {history.map((request, index) => (
              <li key={index}>{request}</li>
            ))}
          </ol>
        </div>
      )}

      <h3 className="h6 mb-0">Follow up</h3>
      <ReviseForm
        key={current._id}
        projectId={projectId}
        docId={current._id}
        docName={current.name}
        keys={[apiKey]}
        job={job}
        earlierRequests={history}
        defaultOutput="replace"
        requestLabel="What should change?"
        requestRequired
        submitLabel="Update resume"
        onBusyChange={onBusyChange}
        onDone={(doc, request) => {
          if (job && doc._id !== current._id)
            saveDraftJob(projectId, doc._id, job)
          setHistory(previous => [...previous, request])
          setCurrent({ _id: doc._id, name: doc.name })
          show(doc._id)
        }}
      />
      <div className="d-flex justify-content-end border-top pt-3">
        <OLButton variant="secondary" onClick={onClose}>
          Done
        </OLButton>
      </div>
    </div>
  )
}
